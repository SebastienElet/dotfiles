import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, ScrollHandle } from "gpui-base";
import {
  agents,
  checking,
  exec,
  focused,
  hc,
  home,
  machines,
  nextCommand,
  panes,
  readTextFile,
  run,
  setBadge,
  spaces,
  terminals,
  theme,
  window,
  writeTextFile,
} from "herdr";

export const CATEGORY_ORDER = ["decision", "human_action", "validation", "external_wait"];

export const CATEGORY_META = {
  decision: { id: "decision", label: "Décisions prêtes", actionable: true },
  human_action: { id: "human_action", label: "Actions humaines", actionable: true },
  validation: { id: "validation", label: "Validations", actionable: true },
  external_wait: { id: "external_wait", label: "Attentes externes", actionable: false },
};

export const MAX_PERSISTED_ITEMS = 100;
export const MAX_DELIVERIES = 200;
export const SUPERVISOR_STALE_MS = 15 * 60 * 1000;

const PRIORITY_WEIGHT = { P0: 0, P1: 1, P2: 2, P3: 3 };

const TRUST_DIALOG_PATTERNS = [
  /Trust this folder\?/i,
  /Do you trust the files in this folder/i,
  /Let's get started[\s\S]{0,200}(?:Sign in|Log in|theme)/i,
];

const DECISION_REASONS = new Set(["WORKFLOW_HUMAN", "REVIEW_VERDICT_HUMAN", "NEEDS_TRIAGE", "NEEDS_DESIGN"]);
const HUMAN_ACTION_REASONS = new Set(["BLOCKED", "PROVIDER_OUTAGE", "DEGRADED", "QUOTA_EXCEEDED"]);
const EXTERNAL_WAIT_REASONS = new Set([
  "WAITING_FOR_CI",
  "WAIT_DEPENDENCY",
  "DEPENDENCY_CONFIRMATION",
  "RUNNING_DEPENDENCY_CONFLICT",
  "REVIEW_NOT_REQUESTED",
  "REVIEW_YIELDED",
  "REVIEWERS_INCOMPLETE",
  "REVIEW_OVERLAP",
  "WORKFLOW_WAIT",
  "RETRY",
  "COOLDOWN",
]);

const ACTIVE_DECISION_STATUSES = new Set(["awaiting_human", "pending", "sent", "claimed"]);

export function hashText(value) {
  const input = String(value ?? "");
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function oneLine(value, maxLen = 180) {
  const clean = String(value ?? "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}j`;
}

function isLocalId(id) {
  return typeof id === "string" && id.length > 0 && !id.includes("/");
}

function isLocalTarget(item) {
  const refs = item.refs ?? item;
  return (refs.machine == null || refs.machine === "local")
    && [refs.terminal, refs.pane, refs.space, item.terminalSnapshot?.address].every((id) => id == null || isLocalId(id));
}

function localLayout(spaces, panes) {
  const localSpaces = spaces.filter((s) => s.machine === null && isLocalId(s.id));
  const tabs = new Set(localSpaces.flatMap((s) => s.tabs.map((t) => t.id)));
  const localPanes = panes.filter((p) => tabs.has(p.tab) && isLocalId(p.terminal));
  return { spaces: localSpaces, panes: localPanes };
}

export function normalizeWorkKey(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const stripped = trimmed.replace(/^(?:issue|pr|pull_request|github|linear|bitbucket):/i, "");
  const ghMatch = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)$/.exec(stripped);
  if (ghMatch) return `github:${ghMatch[1]}#${ghMatch[2]}`;
  const linearMatch = /^([A-Z][A-Z0-9]+-\d+)$/.exec(stripped);
  if (linearMatch) return `linear:${linearMatch[1]}`;
  return stripped.toLowerCase();
}

export function parseWorkKeyFromBranch(branch, repoName) {
  if (!branch || typeof branch !== "string") return null;
  const linear = /\b([A-Z]{2,10}-\d+)\b/.exec(branch);
  if (linear) return `linear:${linear[1]}`;
  const num = /(?:^|[/_-])(?:issues?|gh)[-_/]?(\d+)(?!\d)/i.exec(branch)?.[1]
    ?? /(?:^|\/)(\d+)(?:[-_]|$)/.exec(branch)?.[1]
    ?? /^#(\d+)$/.exec(branch)?.[1];
  if (num && repoName) return `github:${repoName}#${num}`;
  return num ? `issue:#${num}` : null;
}

export function detectTrustDialog(screenText) {
  if (!screenText || typeof screenText !== "string") return null;
  const tail = screenText.split("\n").slice(-25).join("\n");
  for (const pattern of TRUST_DIALOG_PATTERNS) {
    const match = pattern.exec(tail);
    if (match) return oneLine(match[0], 120);
  }
  return null;
}

export function normalizeReason(reason) {
  if (!reason || typeof reason !== "string") return "";
  return reason
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[\s-]+/g, "_")
    .toUpperCase();
}

export function computeDependencyImpact(planItems = [], extraEdges = []) {
  const blockedByToDependents = new Map();
  const addEdge = (blockerRaw, dependentRaw) => {
    const blocker = normalizeWorkKey(blockerRaw);
    const dependent = normalizeWorkKey(dependentRaw);
    if (!blocker || !dependent || blocker === dependent) return;
    if (!blockedByToDependents.has(blocker)) blockedByToDependents.set(blocker, new Set());
    blockedByToDependents.get(blocker).add(dependent);
  };

  for (const item of planItems) {
    const candidate = item?.candidate;
    const workKey = normalizeWorkKey(candidate?.work_id ?? candidate?.id);
    if (!workKey) continue;
    for (const dep of candidate?.dependencies ?? []) {
      if (dep?.resolution && dep.resolution !== "open") continue;
      addEdge(dep?.key, workKey);
    }
  }

  for (const edge of extraEdges) {
    addEdge(edge?.blocker, edge?.dependent);
  }

  const impact = new Map();
  for (const blocker of blockedByToDependents.keys()) {
    const directSet = new Set(blockedByToDependents.get(blocker));
    const visited = new Set([blocker, ...directSet]);
    const queue = [...directSet];
    const indirectSet = new Set();
    while (queue.length > 0) {
      const current = queue.shift();
      const nextNodes = blockedByToDependents.get(current);
      if (!nextNodes) continue;
      for (const next of nextNodes) {
        if (visited.has(next)) continue;
        visited.add(next);
        indirectSet.add(next);
        queue.push(next);
      }
    }
    impact.set(blocker, {
      direct: [...directSet].sort(),
      indirect: [...indirectSet].sort(),
    });
  }
  return impact;
}

function terminalStatus(terminal) {
  if (!terminal) return null;
  if (typeof terminal.status === "string") return terminal.status;
  return terminal.status?.state ?? null;
}

function terminalReport(terminal) {
  if (terminal?.report && typeof terminal.report === "object") return terminal.report;
  if (terminal?.status && typeof terminal.status === "object") return terminal.status;
  return null;
}

function findWorktreeContext(terminal, spaces, panes, repoByCwd) {
  const pane = panes.find((p) => p.terminal === terminal.address) ?? null;
  const space = spaces.find((s) => s.tabs?.some((t) => t.id === pane?.tab))
    ?? spaces.find((s) => s.id === terminal.labels?.["herdr.space"])
    ?? null;
  const cwd = pane?.cwd ?? terminal.foreground?.cwd ?? terminal.cwd ?? space?.folder ?? null;
  const branch = pane?.branch ?? space?.branch ?? null;
  const repoName = (cwd && repoByCwd?.[cwd]) || null;
  return { pane, space, cwd, branch, repoName };
}

function extractTerminalSignals({ terminals, agents, spaces, panes, screenChecks, repoByCwd, nowMs }) {
  const signals = [];
  const agentMap = new Map(agents.map((a) => [a.address, a]));

  for (const term of terminals) {
    if (term.state !== "live") continue;
    const status = terminalStatus(term);
    const report = terminalReport(term);
    const agent = agentMap.get(term.address) ?? null;
    const ctx = findWorktreeContext(term, spaces, panes, repoByCwd);
    const causeFromBranch = parseWorkKeyFromBranch(ctx.branch, ctx.repoName);
    const causeKey = causeFromBranch ?? `terminal:local/${term.address}`;
    const sinceMs = term.status_ms ?? agent?.since ?? term.created_ms ?? nowMs;
    const msg = oneLine(report?.msg ?? "", 220);

    if (status === "blocked") {
      const kind = report?.kind ?? null;
      const category = kind === "question" ? "decision" : kind === "auth" ? "human_action" : "validation";
      const isPermission = category === "validation";
      const questionKey = category === "decision" ? `q:${term.address}:${term.turn ?? 0}:${hashText(msg || term.address)}` : null;
      signals.push({
        signalId: `hc:${term.address}:${status}:${term.turn ?? 0}:${hashText(msg)}`,
        source: "hc",
        category,
        causeKey,
        questionKey,
        title: msg || (isPermission ? "Permission requise dans la CLI" : kind === "auth" ? "Authentification requise" : "Question de l’agent"),
        summary: msg || `${agent?.program?.name ?? term.agent ?? term.address} attend votre intervention`,
        recommendedChoice: isPermission
          ? "Vérifier le contexte dans la CLI avant d’approuver"
          : kind === "auth"
            ? "Ouvrir la CLI pour compléter l’authentification"
            : "Répondre depuis la vue ou ouvrir la CLI",
        productImpact: ctx.space?.name ? `Espace ${ctx.space.name}${ctx.branch ? ` (${ctx.branch})` : ""}` : "Non précisé",
        priority: isPermission ? "P1" : "P2",
        createdAt: sinceMs,
        replyRoute: isPermission || kind === "auth" ? "cli_focus" : "hc_send",
        terminalSnapshot: {
          address: term.address,
          state: term.state,
          status,
          statusMs: term.status_ms ?? null,
          turn: term.turn ?? 0,
          msg: report?.msg ?? "",
          kind,
        },
        refs: {
          machine: "local",
          ticket: null,
          worktree: ctx.cwd,
          branch: ctx.branch,
          pr: null,
          ci: null,
          terminal: term.address,
          pane: ctx.pane?.pane ?? agent?.pane ?? null,
          space: ctx.space?.id ?? agent?.space ?? null,
          spaceName: ctx.space?.name ?? agent?.space_name ?? null,
          decisionId: null,
        },
      });
      continue;
    }

    if (status === "error") {
      signals.push({
        signalId: `hc:${term.address}:error:${term.turn ?? 0}:${hashText(msg)}`,
        source: "hc",
        category: "human_action",
        causeKey,
        questionKey: null,
        title: msg || "Agent arrêté sur une erreur",
        summary: msg || `${agent?.program?.name ?? term.agent ?? term.address} a remonté une erreur`,
        recommendedChoice: "Inspecter l’erreur dans la CLI puis relancer ou corriger",
        productImpact: ctx.space?.name ? `Espace ${ctx.space.name}${ctx.branch ? ` (${ctx.branch})` : ""}` : "Non précisé",
        priority: "P1",
        createdAt: sinceMs,
        replyRoute: "cli_focus",
        terminalSnapshot: {
          address: term.address,
          state: term.state,
          status,
          statusMs: term.status_ms ?? null,
          turn: term.turn ?? 0,
          msg: report?.msg ?? "",
          kind: "error",
        },
        refs: {
          machine: "local",
          ticket: null,
          worktree: ctx.cwd,
          branch: ctx.branch,
          pr: null,
          ci: null,
          terminal: term.address,
          pane: ctx.pane?.pane ?? agent?.pane ?? null,
          space: ctx.space?.id ?? agent?.space ?? null,
          spaceName: ctx.space?.name ?? agent?.space_name ?? null,
          decisionId: null,
        },
      });
      continue;
    }

    if (status === null && screenChecks?.[term.address]) {
      const trustMsg = detectTrustDialog(screenChecks[term.address]);
      if (trustMsg) {
        signals.push({
          signalId: `hc-dialog:${term.address}:${hashText(trustMsg)}`,
          source: "hc",
          category: "human_action",
          causeKey,
          questionKey: null,
          title: `Dialogue interactif non signalé : ${trustMsg}`,
          summary: "La CLI attend une confirmation initiale sans émettre OSC 7501",
          recommendedChoice: "Rejoindre la CLI pour valider ou refuser explicitement",
          productImpact: ctx.space?.name ? `Bloque le démarrage dans ${ctx.space.name}` : "Bloque le démarrage de la CLI",
          priority: "P1",
          createdAt: sinceMs,
          replyRoute: "cli_focus",
          terminalSnapshot: {
            address: term.address,
            state: term.state,
            status: null,
            statusMs: null,
            turn: term.turn ?? 0,
            msg: trustMsg,
            kind: "dialog",
          },
          refs: {
            machine: "local",
            ticket: null,
            worktree: ctx.cwd,
            branch: ctx.branch,
            pr: null,
            ci: null,
            terminal: term.address,
            pane: ctx.pane?.pane ?? agent?.pane ?? null,
            space: ctx.space?.id ?? agent?.space ?? null,
            spaceName: ctx.space?.name ?? agent?.space_name ?? null,
            decisionId: null,
          },
        });
      }
    }
  }

  return signals;
}

function classifySupervisorDecision(decision) {
  const kind = String(decision?.kind ?? "").toLowerCase();
  const status = String(decision?.status ?? "").toLowerCase();
  if (!ACTIVE_DECISION_STATUSES.has(status)) return null;
  if (kind.includes("question") || kind.includes("review")) return "decision";
  if (kind.includes("blocked") || kind.includes("ci_failure") || kind.includes("ci_intervention") || kind.includes("finished_without_pr")) {
    return "human_action";
  }
  if (status === "awaiting_human") return "decision";
  return null;
}

function extractSupervisorSignals(supervisor, nowMs) {
  const signals = [];
  if (!supervisor?.data) return signals;
  const data = supervisor.data;

  for (const dec of data.decisions ?? []) {
    const category = classifySupervisorDecision(dec);
    if (!category) continue;
    const primarySource = dec.sources?.[0] ?? null;
    const causeKey = normalizeWorkKey(primarySource?.reference ?? dec.id) ?? `supervisor:${dec.id}`;
    const isQuestion = String(dec.kind ?? "").toLowerCase().includes("question");
    const questionKey = isQuestion ? `sup-q:${dec.id}:${hashText(dec.summary ?? dec.reason)}` : null;
    const createdAt = Date.parse(dec.updated_at ?? "") || nowMs;
    const isReviewResume = String(dec.kind ?? "").toLowerCase().includes("review") && dec.status === "awaiting_human";

    const ticketSource = (dec.sources ?? []).find((s) => !/\/pull\/\d+/.test(s?.url ?? "")) ?? primarySource;
    const prSource = (dec.sources ?? []).find((s) => /\/pull\/\d+/.test(s?.url ?? "")) ?? null;
    const ticketLabel = displayWorkKey(normalizeWorkKey(ticketSource?.reference ?? causeKey) ?? ticketSource?.reference ?? causeKey);

    signals.push({
      signalId: `sup-dec:${dec.id}`,
      source: "agent-supervisor",
      category,
      causeKey,
      questionKey,
      title: oneLine(dec.summary || dec.reason || dec.id, 180),
      summary: oneLine(dec.pending_blocker || dec.reason || dec.summary || "", 220),
      recommendedChoice: isReviewResume
        ? "Répondre depuis la vue (resume-review) pour autoriser la reprise bornée"
        : "Arbitrer dans le ticket source ou débloquer la session",
      productImpact: primarySource?.repository ? `Dépôt ${primarySource.repository}` : "Non précisé",
      priority: dec.status === "awaiting_human" ? "P1" : "P2",
      createdAt,
      replyRoute: isReviewResume ? "supervisor_resume" : "none",
      refs: {
        machine: "local",
        ticket: ticketSource?.url ? { label: ticketLabel, url: ticketSource.url } : { label: ticketLabel, url: null },
        worktree: null,
        branch: null,
        pr: prSource?.url ? { label: prSource.reference ?? "PR", url: prSource.url } : null,
        ci: null,
        terminal: null,
        pane: null,
        space: null,
        spaceName: primarySource?.repository ?? null,
        decisionId: dec.id,
      },
    });
  }

  for (const item of data.plan?.items ?? []) {
    const candidate = item?.candidate;
    if (!candidate) continue;
    const reason = normalizeReason(item.reason);
    let category = null;
    if (DECISION_REASONS.has(reason) || candidate.human_request) category = "decision";
    else if (HUMAN_ACTION_REASONS.has(reason)) category = "human_action";
    else if (EXTERNAL_WAIT_REASONS.has(reason)) category = "external_wait";
    if (!category) continue;

    const workKey = normalizeWorkKey(candidate.work_id ?? candidate.id);
    if (!workKey) continue;
    const createdAt = Date.parse(candidate.queued_at ?? "") || nowMs;
    const explanation = oneLine(item.explanation || reason, 200);
    const ticketUrl = candidate.url ?? buildTicketUrl(workKey);

    signals.push({
      signalId: `sup-plan:${candidate.id}:${reason}`,
      source: "agent-supervisor",
      category,
      causeKey: workKey,
      questionKey: candidate.human_request ? `sup-req:${workKey}:${hashText(candidate.human_request)}` : null,
      title: oneLine(candidate.human_request || `${displayWorkKey(workKey)} — ${explanation}`, 180),
      summary: explanation,
      recommendedChoice:
        category === "external_wait"
          ? "Attendre la levée de la dépendance ou de la CI"
          : "Consulter le ticket et arbitrer le déblocage",
      productImpact: candidate.repository ? `Dépôt ${candidate.repository}` : "Non précisé",
      priority: candidate.priority ?? (category === "external_wait" ? "P3" : "P2"),
      createdAt,
      replyRoute: "none",
      refs: {
        machine: "local",
        ticket: ticketUrl ? { label: displayWorkKey(workKey), url: ticketUrl } : { label: displayWorkKey(workKey), url: null },
        worktree: null,
        branch: null,
        pr: null,
        ci: reason === "WAITING_FOR_CI" ? { state: "PENDING", url: ticketUrl } : null,
        terminal: null,
        pane: null,
        space: null,
        spaceName: candidate.repository ?? null,
        decisionId: null,
      },
    });
  }

  return signals;
}

function extractGithubSignals(github, nowMs) {
  const signals = [];
  if (!github?.prs?.length) return signals;

  for (const pr of github.prs) {
    if (pr.state && pr.state !== "OPEN") continue;
    const repo = pr.repository ?? github.repo ?? null;
    const issueNum = pr.closes?.[0] ?? null;
    const causeKey = issueNum && repo ? `github:${repo}#${issueNum}` : repo ? `github:${repo}#pr-${pr.number}` : `pr:${pr.number}`;
    const ciState = summarizeCi(pr.statusCheckRollup);
    const createdAt = Date.parse(pr.updatedAt ?? "") || nowMs;
    const prRef = { label: `PR #${pr.number}`, url: pr.url ?? null };
    const ciRef = ciState ? { state: ciState, url: pr.url ? `${pr.url}/checks` : null } : null;

    if (ciState === "FAIL") {
      signals.push({
        signalId: `gh-ci:${repo ?? ""}:${pr.number}`,
        source: "github",
        category: "human_action",
        causeKey,
        questionKey: null,
        title: `CI en échec sur PR #${pr.number} — ${oneLine(pr.title, 120)}`,
        summary: `Branche ${pr.headRefName ?? "?"} · checks en échec`,
        recommendedChoice: "Inspecter les logs CI ou demander une correction ciblée",
        productImpact: repo ? `Livraison PR #${pr.number} (${repo})` : `PR #${pr.number}`,
        priority: "P1",
        createdAt,
        replyRoute: "none",
        refs: { machine: pr.machine ?? "local", ticket: issueNum && repo ? { label: `#${issueNum}`, url: `https://github.com/${repo}/issues/${issueNum}` } : null, worktree: pr.worktree ?? null, branch: pr.headRefName ?? null, pr: prRef, ci: ciRef, terminal: null, pane: null, space: null, spaceName: repo, decisionId: null },
      });
    } else if (pr.reviewRequestedFromMe || (!pr.isDraft && pr.reviewDecision === "REVIEW_REQUIRED" && pr.isMine)) {
      const category = pr.reviewRequestedFromMe ? "validation" : "external_wait";
      signals.push({
        signalId: `gh-pr:${repo ?? ""}:${pr.number}:${category}`,
        source: "github",
        category,
        causeKey,
        questionKey: null,
        title: `${category === "validation" ? "Validation requise" : "En attente de revue"} · PR #${pr.number} — ${oneLine(pr.title, 110)}`,
        summary: `Branche ${pr.headRefName ?? "?"} · CI ${ciState ?? "n/a"}`,
        recommendedChoice: category === "validation" ? "Relire et valider la PR sur GitHub" : "Attendre la revue externe",
        productImpact: repo ? `Livraison PR #${pr.number} (${repo})` : `PR #${pr.number}`,
        priority: category === "validation" ? "P2" : "P3",
        createdAt,
        replyRoute: "none",
        refs: { machine: pr.machine ?? "local", ticket: issueNum && repo ? { label: `#${issueNum}`, url: `https://github.com/${repo}/issues/${issueNum}` } : null, worktree: pr.worktree ?? null, branch: pr.headRefName ?? null, pr: prRef, ci: ciRef, terminal: null, pane: null, space: null, spaceName: repo, decisionId: null },
      });
    } else if (ciState === "PENDING") {
      signals.push({
        signalId: `gh-ci-wait:${repo ?? ""}:${pr.number}`,
        source: "github",
        category: "external_wait",
        causeKey,
        questionKey: null,
        title: `CI en cours · PR #${pr.number} — ${oneLine(pr.title, 120)}`,
        summary: `Branche ${pr.headRefName ?? "?"} · vérifications en attente`,
        recommendedChoice: "Attendre la fin de la CI",
        productImpact: repo ? `Livraison PR #${pr.number} (${repo})` : `PR #${pr.number}`,
        priority: "P3",
        createdAt,
        replyRoute: "none",
        refs: { machine: pr.machine ?? "local", ticket: issueNum && repo ? { label: `#${issueNum}`, url: `https://github.com/${repo}/issues/${issueNum}` } : null, worktree: pr.worktree ?? null, branch: pr.headRefName ?? null, pr: prRef, ci: ciRef, terminal: null, pane: null, space: null, spaceName: repo, decisionId: null },
      });
    }
  }

  return signals;
}

function extractInboxSignals(inbox, nowMs) {
  const signals = [];
  if (!Array.isArray(inbox?.items)) return signals;

  for (const entry of inbox.items) {
    if (!entry || entry.resolved || !isLocalTarget(entry)) continue;
    const category = CATEGORY_META[entry.category] ? entry.category : "decision";
    const causeKey = normalizeWorkKey(entry.causeKey ?? entry.ticket?.key ?? entry.cause) ?? `inbox:${entry.id}`;
    const questionKey = entry.questionKey ?? `inbox-q:${entry.id}:${hashText(entry.question ?? entry.title)}`;
    const replyRoute = entry.replyRoute
      ?? (category === "validation" ? "cli_focus" : entry.terminal ? "hc_send" : "inbox_resolve");

    signals.push({
      signalId: `inbox:${entry.id}`,
      source: "inbox",
      category,
      causeKey,
      questionKey,
      title: oneLine(entry.title || entry.question || "Demande enregistrée", 180),
      summary: oneLine(entry.question || entry.summary || "", 220),
      recommendedChoice: oneLine(entry.recommendedChoice || "Non renseigné", 180),
      productImpact: oneLine(entry.productImpact || "Non précisé", 180),
      priority: entry.priority ?? "P2",
      createdAt: Date.parse(entry.createdAt ?? "") || Number(entry.createdAt) || nowMs,
      replyRoute,
      terminalSnapshot: entry.terminalSnapshot ?? null,
      refs: {
        machine: "local",
        ticket: entry.ticket ?? null,
        worktree: entry.worktree ?? null,
        branch: entry.branch ?? null,
        pr: entry.pr ?? null,
        ci: entry.ci ?? null,
        terminal: entry.terminal ?? null,
        pane: entry.pane ?? null,
        space: entry.space ?? null,
        spaceName: entry.spaceName ?? null,
        decisionId: entry.decisionId ?? null,
      },
    });
  }

  return signals;
}

export function summarizeCi(rollup) {
  if (!Array.isArray(rollup) || rollup.length === 0) return null;
  let pending = false;
  for (const check of rollup) {
    const conclusion = String(check?.conclusion ?? check?.state ?? "").toUpperCase();
    const status = String(check?.status ?? "").toUpperCase();
    if (["FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED", "CANCELLED"].includes(conclusion)) return "FAIL";
    if (["PENDING", "QUEUED", "IN_PROGRESS", "EXPECTED"].includes(status) || ["PENDING", "EXPECTED", ""].includes(conclusion)) {
      pending = true;
    }
  }
  return pending ? "PENDING" : "PASS";
}

function buildTicketUrl(workKey) {
  const gh = /^github:([^#]+)#(\d+)$/.exec(workKey ?? "");
  if (gh) return `https://github.com/${gh[1]}/issues/${gh[2]}`;
  return null;
}

export function displayWorkKey(workKey) {
  if (!workKey) return "";
  return workKey.replace(/^(?:github|linear):/, "");
}

function categoryUrgency(category) {
  return { validation: 4, human_action: 3, decision: 2, external_wait: 1 }[category] ?? 0;
}

function pickAuthoritativeRoute(signals) {
  if (signals.some((s) => s.replyRoute === "cli_focus")) return "cli_focus";
  if (signals.some((s) => s.replyRoute === "supervisor_resume")) return "supervisor_resume";
  if (signals.some((s) => s.replyRoute === "hc_send")) return "hc_send";
  if (signals.some((s) => s.replyRoute === "inbox_resolve")) return "inbox_resolve";
  return "none";
}

function mergeRefs(signals) {
  const merged = {
    machine: "local",
    ticket: null,
    worktree: null,
    branch: null,
    pr: null,
    ci: null,
    terminal: null,
    pane: null,
    space: null,
    spaceName: null,
    decisionId: null,
  };
  for (const s of signals) {
    const r = s.refs ?? {};
    if (!merged.ticket && r.ticket) merged.ticket = r.ticket;
    if (!merged.worktree && r.worktree) merged.worktree = r.worktree;
    if (!merged.branch && r.branch) merged.branch = r.branch;
    if (!merged.pr && r.pr) merged.pr = r.pr;
    if (!merged.ci && r.ci) merged.ci = r.ci;
    if (!merged.terminal && r.terminal) merged.terminal = r.terminal;
    if (!merged.pane && r.pane) merged.pane = r.pane;
    if (!merged.space && r.space) merged.space = r.space;
    if (!merged.spaceName && r.spaceName) merged.spaceName = r.spaceName;
    if (!merged.decisionId && r.decisionId) merged.decisionId = r.decisionId;
  }
  return merged;
}

function computeWaitCost(createdAt, priority, directCount, indirectCount, nowMs) {
  const parts = [formatDuration(Math.max(0, nowMs - createdAt))];
  if (priority) parts.push(priority);
  if (directCount > 0 || indirectCount > 0) {
    parts.push(`débloque ${directCount} direct${directCount > 1 ? "s" : ""}${indirectCount > 0 ? `, ${indirectCount} indirect${indirectCount > 1 ? "s" : ""}` : ""}`);
  }
  return parts.join(" · ");
}

function collectUnavailableSources({ machines, supervisor, github, linear, inbox, stateError, nowMs }) {
  const issues = [];

  if (machines.some((m) => m.name === null && m.layout === "unavailable")) {
    issues.push({ id: "machine:local", source: "Herdr Core", reason: "Indisponible sur ce Mac" });
  }

  if (supervisor?.error) {
    issues.push({ id: "supervisor", source: "Agent Supervisor", reason: oneLine(supervisor.error, 140) });
  } else if (supervisor?.data) {
    const d = supervisor.data;
    if (d.observations_available === false || d.planning_inputs_available === false) {
      issues.push({ id: "supervisor:inputs", source: "Agent Supervisor", reason: "Observations ou entrées de planification indisponibles" });
    }
    if (Array.isArray(d.recent_errors) && d.recent_errors.length > 0) {
      issues.push({ id: "supervisor:errors", source: "Agent Supervisor", reason: oneLine(d.recent_errors[0], 140) });
    }
    const observedMs = Date.parse(d.source_observed_at ?? "");
    if (Number.isFinite(observedMs) && nowMs - observedMs > SUPERVISOR_STALE_MS) {
      issues.push({
        id: "supervisor:stale",
        source: "Agent Supervisor",
        reason: `Dernière observation ancienne (${formatDuration(nowMs - observedMs)})`,
      });
    }
  }

  if (github?.error) {
    issues.push({ id: "github", source: "GitHub (gh)", reason: oneLine(github.error, 140) });
  }
  if (linear?.error) {
    issues.push({ id: "linear", source: "Linear", reason: oneLine(linear.error, 140) });
  }
  if (inbox?.error) {
    issues.push({ id: "inbox", source: "Inbox locale", reason: oneLine(inbox.error, 140) });
  }
  if (stateError) {
    issues.push({ id: "state", source: "Persistance locale", reason: oneLine(stateError, 140) });
  }

  return issues;
}

function githubSignalRepo(sig, saved) {
  const match = /^gh-(?:ci|pr|ci-wait):([^:]*):/.exec(sig?.signalId ?? "");
  if (match) return match[1] || null;
  return saved?.refs?.spaceName ?? null;
}

export function buildInterventionsView({
  terminals = [],
  agents = [],
  spaces = [],
  panes = [],
  machines = [],
  screenChecks = {},
  repoByCwd = {},
  supervisor = null,
  github = null,
  linear = null,
  inbox = null,
  persistedState = null,
  stateError = null,
  nowMs = Date.now(),
} = {}) {
  const localTerminals = terminals.filter((t) => isLocalId(t.address));
  const rawSignals = [
    ...extractTerminalSignals({ terminals: localTerminals, agents, ...localLayout(spaces, panes), screenChecks, repoByCwd, nowMs }),
    ...extractSupervisorSignals(supervisor, nowMs),
    ...extractGithubSignals(github, nowMs),
    ...extractInboxSignals(inbox, nowMs),
  ];

  const dependencyMap = computeDependencyImpact(supervisor?.data?.plan?.items ?? [], github?.edges ?? []);
  const repoByWorkKey = new Map();
  for (const item of supervisor?.data?.plan?.items ?? []) {
    const key = normalizeWorkKey(item?.candidate?.work_id ?? item?.candidate?.id);
    if (key && item?.candidate?.repository) repoByWorkKey.set(key, item.candidate.repository);
  }
  const groups = new Map();

  for (const sig of rawSignals) {
    if (!isLocalTarget(sig)) continue;
    const groupKey = sig.questionKey ? `${sig.causeKey}::${sig.questionKey}` : sig.causeKey;
    if (!groups.has(groupKey)) groups.set(groupKey, []);
    groups.get(groupKey).push(sig);
  }

  const deliveries = persistedState?.deliveries && typeof persistedState.deliveries === "object"
    ? { ...persistedState.deliveries }
    : {};
  const liveTerminals = new Map(localTerminals.filter((t) => t.state === "live").map((t) => [t.address, t]));
  const itemsById = new Map();

  for (const [groupKey, signals] of groups.entries()) {
    signals.sort((a, b) => categoryUrgency(b.category) - categoryUrgency(a.category) || a.createdAt - b.createdAt);
    const primary = signals[0];
    const refs = mergeRefs(signals);
    const depInfo = dependencyMap.get(primary.causeKey) ?? { direct: [], indirect: [] };
    const createdAt = Math.min(...signals.map((s) => s.createdAt));
    const priority = signals.map((s) => s.priority).sort((a, b) => (PRIORITY_WEIGHT[a] ?? 9) - (PRIORITY_WEIGHT[b] ?? 9))[0] ?? "P2";
    const id = `req:${hashText(groupKey)}`;
    const delivery = deliveries[id] ?? null;
    const knownRepo = repoByWorkKey.get(primary.causeKey);
    const productImpact = primary.productImpact !== "Non précisé"
      ? primary.productImpact
      : knownRepo
        ? `Dépôt ${knownRepo}`
        : primary.productImpact;

    itemsById.set(id, {
      id,
      groupKey,
      causeKey: primary.causeKey,
      questionKey: primary.questionKey,
      category: primary.category,
      title: primary.title,
      summary: primary.summary,
      recommendedChoice: primary.recommendedChoice,
      productImpact,
      priority,
      createdAt,
      waitCost: computeWaitCost(createdAt, priority, depInfo.direct.length, depInfo.indirect.length, nowMs),
      unblocksDirect: depInfo.direct.map(displayWorkKey),
      unblocksIndirect: depInfo.indirect.map(displayWorkKey),
      refs,
      replyRoute: pickAuthoritativeRoute(signals),
      terminalSnapshot: signals.find((s) => s.terminalSnapshot)?.terminalSnapshot ?? null,
      signals: signals.map((s) => ({
        signalId: s.signalId,
        source: s.source,
        category: s.category,
        title: s.title,
        summary: s.summary,
      })),
      delivery,
      persistedOnly: false,
    });
  }

  const localCoreUnavailable = machines.some((m) => m.name === null && m.layout === "unavailable");
  const supervisorRefreshed = Boolean(
    supervisor?.data
    && !supervisor.error
    && supervisor.data.observations_available !== false
    && supervisor.data.planning_inputs_available !== false,
  );
  const inboxRefreshed = Boolean(inbox && !inbox.error && Array.isArray(inbox.items));
  const githubRefreshed = Boolean(github && !github.error && Array.isArray(github.prs));
  const refreshedGithubRepos = githubRefreshed
    ? new Set([github.repo, ...github.prs.map((p) => p?.repository)].filter(Boolean))
    : new Set();

  const isSavedSignalResolved = (sig, saved) => {
    if (sig.source === "github") {
      if (!githubRefreshed) return false;
      const repo = githubSignalRepo(sig, saved);
      return repo ? refreshedGithubRepos.has(repo) : true;
    }
    if (sig.source === "agent-supervisor") return supervisorRefreshed;
    if (sig.source === "inbox") return inboxRefreshed;
    if (sig.source === "hc") {
      if (localCoreUnavailable) return false;
      const termAddr = saved.refs?.terminal;
      if (!termAddr || !liveTerminals.has(termAddr)) return false;
      const st = terminalStatus(liveTerminals.get(termAddr));
      if (st === "working" || st === "idle" || st === "done" || st === "blocked" || st === "error") return true;
      return st === null && saved.terminalSnapshot?.kind === "dialog" && typeof screenChecks?.[termAddr] === "string";
    }
    return false;
  };

  for (const saved of persistedState?.openItems ?? []) {
    if (!saved?.id || itemsById.has(saved.id) || !isLocalTarget(saved)) continue;
    const del = deliveries[saved.id] ?? saved.delivery ?? null;
    if (del?.state === "applied" || saved.dismissed) continue;
    if (saved.category === "external_wait") continue;
    const savedSignals = Array.isArray(saved.signals) ? saved.signals : [];
    const remainingSignals = savedSignals.length > 0
      ? savedSignals.filter((sig) => !isSavedSignalResolved(sig, saved))
      : savedSignals;
    if (savedSignals.length > 0 && remainingSignals.length === 0) continue;
    if (savedSignals.length === 0) {
      const st = terminalStatus(liveTerminals.get(saved.refs?.terminal));
      if (st === "working" || st === "idle" || st === "done") continue;
    }
    const createdAt = saved.createdAt ?? nowMs;
    itemsById.set(saved.id, {
      ...saved,
      signals: remainingSignals,
      delivery: del,
      persistedOnly: true,
      waitCost: computeWaitCost(
        createdAt,
        saved.priority,
        saved.unblocksDirect?.length ?? 0,
        saved.unblocksIndirect?.length ?? 0,
        nowMs,
      ),
    });
  }

  const allItems = [...itemsById.values()].map((item) => ({
    ...item,
    replyRoute: item.replyRoute === "hc_send" && !item.terminalSnapshot ? "cli_focus" : item.replyRoute,
    terminalUnavailable: Boolean(item.refs?.terminal && !liveTerminals.has(item.refs.terminal)),
  })).sort((a, b) => {
    const pDiff = (PRIORITY_WEIGHT[a.priority] ?? 9) - (PRIORITY_WEIGHT[b.priority] ?? 9);
    if (pDiff !== 0) return pDiff;
    return a.createdAt - b.createdAt;
  });

  const sections = CATEGORY_ORDER.map((categoryId) => ({
    ...CATEGORY_META[categoryId],
    items: allItems.filter((item) => item.category === categoryId),
  }));

  const actionableCount = sections
    .filter((s) => s.actionable)
    .reduce((sum, s) => sum + s.items.length, 0);

  const unavailableSources = collectUnavailableSources({
    machines,
    supervisor,
    github,
    linear,
    inbox,
    stateError,
    nowMs,
  });

  const nothingDependsOnUser = actionableCount === 0;
  const emptyBanner = nothingDependsOnUser
    ? unavailableSources.length > 0
      ? `Rien ne dépend de vous sur les sources joignables (${unavailableSources.length} source${unavailableSources.length > 1 ? "s" : ""} indisponible${unavailableSources.length > 1 ? "s" : ""}).`
      : "Rien ne dépend de vous."
    : null;

  const trimmedDeliveries = Object.fromEntries(
    Object.entries(deliveries)
      .sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0))
      .slice(0, MAX_DELIVERIES),
  );

  const nextPersistedState = {
    schema: 1,
    updatedAt: nowMs,
    openItems: allItems
      .filter((item) => item.category !== "external_wait")
      .slice(0, MAX_PERSISTED_ITEMS)
      .map(({ delivery: _d, terminalUnavailable: _u, ...rest }) => rest),
    deliveries: trimmedDeliveries,
  };

  return {
    sections,
    allItems,
    actionableCount,
    nothingDependsOnUser,
    emptyBanner,
    unavailableSources,
    nextPersistedState,
  };
}

export const DELIVERY_STATES = {
  PENDING: "pending",
  SENDING: "sending",
  SENT: "sent",
  APPLIED: "applied",
  UNCERTAIN: "uncertain",
  STALE: "stale",
};

export const DELIVERY_LABELS = {
  pending: "En attente",
  sending: "Envoi…",
  sent: "Transmise",
  applied: "Appliquée",
  uncertain: "Incertaine",
  stale: "Obsolète",
};

const DELIVERY_STATE_RANK = {
  [DELIVERY_STATES.PENDING]: 1,
  [DELIVERY_STATES.SENDING]: 2,
  [DELIVERY_STATES.STALE]: 3,
  [DELIVERY_STATES.UNCERTAIN]: 3,
  [DELIVERY_STATES.SENT]: 4,
  [DELIVERY_STATES.APPLIED]: 5,
};

export function pickNewerDelivery(current, incoming) {
  if (!current) return incoming ?? null;
  if (!incoming) return current;
  const currentAt = Number(current.updatedAt) || 0;
  const incomingAt = Number(incoming.updatedAt) || 0;
  if (incomingAt > currentAt) return incoming;
  if (currentAt > incomingAt) return current;
  const currentRank = DELIVERY_STATE_RANK[current.state] ?? 0;
  const incomingRank = DELIVERY_STATE_RANK[incoming.state] ?? 0;
  if (incomingRank > currentRank) return incoming;
  return current;
}

export function mergeDeliveries(currentDeliveries = {}, incomingDeliveries = {}) {
  const merged = {};
  const keys = new Set([
    ...Object.keys(currentDeliveries ?? {}),
    ...Object.keys(incomingDeliveries ?? {}),
  ]);
  for (const key of keys) {
    const chosen = pickNewerDelivery(currentDeliveries?.[key], incomingDeliveries?.[key]);
    if (chosen) merged[key] = chosen;
  }
  return Object.fromEntries(
    Object.entries(merged)
      .sort((a, b) => (Number(b[1]?.updatedAt) || 0) - (Number(a[1]?.updatedAt) || 0))
      .slice(0, MAX_DELIVERIES),
  );
}

export function recoverInterruptedDeliveries(persistedState, nowMs = Date.now()) {
  if (!persistedState || typeof persistedState !== "object") {
    return { state: persistedState, recoveredCount: 0 };
  }
  const deliveries = persistedState.deliveries;
  if (!deliveries || typeof deliveries !== "object") {
    return { state: persistedState, recoveredCount: 0 };
  }
  let recoveredCount = 0;
  const nextDeliveries = {};
  for (const [id, record] of Object.entries(deliveries)) {
    if (record && (record.state === DELIVERY_STATES.SENDING || record.state === DELIVERY_STATES.SENT)) {
      recoveredCount += 1;
      nextDeliveries[id] = {
        ...record,
        state: DELIVERY_STATES.UNCERTAIN,
        detail: "Envoi interrompu avant confirmation : vérifiez la CLI puis confirmez le renvoi si nécessaire.",
        updatedAt: Math.max(nowMs, (Number(record.updatedAt) || 0) + 1),
      };
    } else {
      nextDeliveries[id] = record;
    }
  }
  if (recoveredCount === 0) {
    return { state: persistedState, recoveredCount: 0 };
  }
  return {
    state: {
      ...persistedState,
      updatedAt: Math.max(nowMs, (Number(persistedState.updatedAt) || 0) + 1),
      deliveries: nextDeliveries,
    },
    recoveredCount,
  };
}

export function snapshotFingerprint(item) {
  const snap = item?.terminalSnapshot;
  const parts = [
    item?.id ?? "",
    item?.replyRoute ?? "",
    item?.refs?.decisionId ?? "",
    snap?.address ?? item?.refs?.terminal ?? "",
    snap?.status ?? "",
    snap?.statusMs ?? "",
    snap?.turn ?? "",
    snap?.msg ?? "",
  ];
  return hashText(parts.join("|"));
}

export function checkFreshness(item, freshTerminal) {
  const snap = item?.terminalSnapshot;
  if (!freshTerminal || freshTerminal.state !== "live") {
    return { ok: false, reason: "Le terminal n’est plus actif." };
  }
  if (freshTerminal.address !== item.refs.terminal || snap?.address !== freshTerminal.address) {
    return { ok: false, reason: "Le terminal ne correspond plus à la demande." };
  }
  const freshState = terminalStatus(freshTerminal);
  if (freshState === "blocked" && (snap.kind !== "question" || terminalReport(freshTerminal)?.kind !== "question")) {
    return { ok: false, reason: "Validation à effectuer directement dans la CLI." };
  }
  const freshMsg = freshTerminal.status?.msg ?? freshTerminal.report?.msg ?? "";
  const freshMs = freshTerminal.status_ms ?? null;
  const freshTurn = freshTerminal.turn ?? 0;

  if (
    freshState !== snap.status
    || freshMs !== snap.statusMs
    || freshTurn !== snap.turn
    || freshMsg !== snap.msg
  ) {
    return {
      ok: false,
      reason: "L’état du terminal a changé depuis la lecture : validation obsolète bloquée.",
    };
  }
  return { ok: true, reason: null };
}

export function evaluateDuplicateGuard(deliveries, itemId, fingerprint, allowRetry = false) {
  const existing = deliveries?.[itemId];
  if (!existing || existing.fingerprint !== fingerprint) {
    return { allowed: true, reason: null };
  }
  if (existing.state === DELIVERY_STATES.SENDING) {
    return { allowed: false, reason: "Envoi déjà en cours pour cette demande." };
  }
  if (existing.state === DELIVERY_STATES.SENT || existing.state === DELIVERY_STATES.APPLIED) {
    return { allowed: false, reason: "Réponse déjà transmise pour cet état (renvoi en double bloqué)." };
  }
  if (existing.state === DELIVERY_STATES.UNCERTAIN && !allowRetry) {
    return { allowed: false, reason: "Livraison précédente incertaine : vérifiez la CLI ou confirmez explicitement le renvoi." };
  }
  return { allowed: true, reason: null };
}

export function classifyTerminalObservation(before, after, sendResult) {
  if (!after || after.state !== "live") {
    return { state: DELIVERY_STATES.UNCERTAIN, detail: "Terminal fermé pendant l’observation." };
  }
  const afterState = typeof after.status === "string" ? after.status : after.status?.state ?? null;
  const afterTurn = after.turn ?? 0;
  const beforeTurn = before?.turn ?? 0;
  const beforeState = before?.status ?? null;

  if (afterTurn > beforeTurn) {
    return { state: DELIVERY_STATES.APPLIED, detail: `Reprise confirmée (tour ${beforeTurn} → ${afterTurn}).` };
  }
  if (afterState === "working" && beforeState !== "working") {
    return { state: DELIVERY_STATES.APPLIED, detail: "Reprise confirmée (agent en cours de travail)." };
  }
  if (beforeState === "blocked" && afterState && afterState !== "blocked" && afterState !== "error") {
    return { state: DELIVERY_STATES.APPLIED, detail: `Blocage levé (état : ${afterState}).` };
  }
  if (sendResult?.started === false) {
    return { state: DELIVERY_STATES.UNCERTAIN, detail: "Réponse transmise mais non confirmée (started=false)." };
  }
  return { state: DELIVERY_STATES.UNCERTAIN, detail: "Réponse transmise mais aucune reprise observée." };
}

export async function executeReply({
  item,
  answer = "",
  deliveries = {},
  runners,
  allowRetry = false,
  now = () => Date.now(),
}) {
  const fingerprint = snapshotFingerprint(item);

  if (!isLocalTarget(item)) {
    return { ok: false, route: item.replyRoute, record: null, detail: "Cette demande ne concerne pas ce Mac." };
  }

  if (item.replyRoute === "cli_focus") {
    const joined = await runners.focusTerminal(item);
    return {
      ok: joined,
      route: "cli_focus",
      record: null,
      detail: joined ? "Terminal focalisé pour action directe." : "Terminal indisponible sur ce Mac.",
    };
  }

  const trimmed = String(answer ?? "").trim();
  if (!trimmed) {
    return { ok: false, route: item.replyRoute, record: null, detail: "Réponse vide refusée." };
  }

  const dup = evaluateDuplicateGuard(deliveries, item.id, fingerprint, allowRetry);
  if (!dup.allowed) {
    return { ok: false, duplicate: true, route: item.replyRoute, record: deliveries[item.id] ?? null, detail: dup.reason };
  }

  const makeRecord = (state, detail, extra = {}) => ({
    itemId: item.id,
    fingerprint,
    route: item.replyRoute,
    state,
    detail,
    answer: trimmed,
    updatedAt: now(),
    ...extra,
  });

  if (item.replyRoute === "supervisor_resume") {
    const decisionId = item.refs?.decisionId;
    if (!decisionId) {
      const record = makeRecord(DELIVERY_STATES.UNCERTAIN, "Identifiant de décision Agent Supervisor manquant.");
      await runners.saveDelivery(record);
      return { ok: false, route: item.replyRoute, record, detail: record.detail };
    }
    await runners.saveDelivery(makeRecord(DELIVERY_STATES.SENDING, "Transmission à Agent Supervisor…"));
    try {
      const res = await runners.resumeSupervisor(decisionId, trimmed);
      const record = res.code === 0
        ? makeRecord(DELIVERY_STATES.APPLIED, "Reprise enregistrée dans Agent Supervisor.")
        : makeRecord(DELIVERY_STATES.UNCERTAIN, res.stderr || res.stdout || `Échec resume-review (exit ${res.code})`);
      await runners.saveDelivery(record);
      return { ok: res.code === 0, route: item.replyRoute, record, detail: record.detail };
    } catch (err) {
      const record = makeRecord(DELIVERY_STATES.UNCERTAIN, `Erreur de transport Agent Supervisor : ${oneLine(err?.message ?? err, 160)}`);
      await runners.saveDelivery(record);
      return { ok: false, route: item.replyRoute, record, detail: record.detail };
    }
  }

  if (item.replyRoute === "inbox_resolve") {
    await runners.saveDelivery(makeRecord(DELIVERY_STATES.SENDING, "Enregistrement de la décision…"));
    try {
      const res = await runners.resolveInbox(item, trimmed);
      const record = res.ok
        ? makeRecord(DELIVERY_STATES.APPLIED, "Décision enregistrée.")
        : makeRecord(DELIVERY_STATES.UNCERTAIN, res.error || "Échec d’enregistrement local.");
      await runners.saveDelivery(record);
      return { ok: res.ok, route: item.replyRoute, record, detail: record.detail };
    } catch (err) {
      const record = makeRecord(DELIVERY_STATES.UNCERTAIN, `Erreur d’enregistrement local : ${oneLine(err?.message ?? err, 160)}`);
      await runners.saveDelivery(record);
      return { ok: false, route: item.replyRoute, record, detail: record.detail };
    }
  }

  if (item.replyRoute === "hc_send") {
    const addr = item.refs?.terminal;
    if (!addr) {
      const record = makeRecord(DELIVERY_STATES.UNCERTAIN, "Aucun terminal cible associé.");
      await runners.saveDelivery(record);
      return { ok: false, route: item.replyRoute, record, detail: record.detail };
    }

    const fresh = await runners.hcGet(addr);
    const freshness = checkFreshness(item, fresh);
    if (!freshness.ok) {
      const record = makeRecord(DELIVERY_STATES.STALE, freshness.reason);
      await runners.saveDelivery(record);
      return { ok: false, stale: true, route: item.replyRoute, record, detail: freshness.reason };
    }

    const before = {
      status: typeof fresh?.status === "string" ? fresh.status : fresh?.status?.state ?? null,
      statusMs: fresh?.status_ms ?? null,
      turn: fresh?.turn ?? 0,
    };

    await runners.saveDelivery(makeRecord(DELIVERY_STATES.SENDING, "Transmission vers la CLI…"));
    let sendRes;
    try {
      sendRes = await runners.hcSend(addr, trimmed, { force: before.status === "blocked" });
    } catch (err) {
      const record = makeRecord(DELIVERY_STATES.UNCERTAIN, `Erreur de transport hc send : ${oneLine(err?.message ?? err, 160)}`);
      await runners.saveDelivery(record);
      return { ok: false, route: item.replyRoute, record, detail: record.detail };
    }
    if (sendRes.code !== 0) {
      const detail = sendRes.stderr || sendRes.stdout || `Échec hc send (exit ${sendRes.code})`;
      const record = makeRecord(DELIVERY_STATES.UNCERTAIN, detail);
      await runners.saveDelivery(record);
      return { ok: false, route: item.replyRoute, record, detail };
    }

    const sentRecord = makeRecord(DELIVERY_STATES.SENT, "Réponse transmise, vérification de la reprise…", {
      sentAt: now(),
      sentTurn: before.turn,
    });
    await runners.saveDelivery(sentRecord);

    let after;
    try {
      after = await runners.observeTerminal(addr, before);
    } catch (err) {
      const record = makeRecord(
        DELIVERY_STATES.UNCERTAIN,
        `Erreur d’observation du terminal : ${oneLine(err?.message ?? err, 160)}`,
        { sentAt: sentRecord.sentAt, sentTurn: before.turn },
      );
      await runners.saveDelivery(record);
      return { ok: false, route: item.replyRoute, record, detail: record.detail };
    }
    const verdict = classifyTerminalObservation(before, after, sendRes.parsed);
    const finalRecord = makeRecord(verdict.state, verdict.detail, { sentAt: sentRecord.sentAt, sentTurn: before.turn });
    await runners.saveDelivery(finalRecord);
    return { ok: verdict.state === DELIVERY_STATES.APPLIED, route: item.replyRoute, record: finalRecord, detail: verdict.detail };
  }

  return { ok: false, route: item.replyRoute, record: null, detail: "Aucune voie de réponse directe pour cette demande." };
}

const STATE_DIR = () => `${home()}/.local/state/herdr-interventions`;
const STATE_PATH = () => `${STATE_DIR()}/state.json`;
const INBOX_PATH = () => `${STATE_DIR()}/inbox.json`;

const GH_TTL_MS = 3 * 60 * 1000;
const MAX_GH_CACHE = 20;
const LINEAR_TTL_MS = 5 * 60 * 1000;

const GH_QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    nameWithOwner
    issues(first: 60, states: OPEN, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes {
        number
        blockedBy(first: 30) { nodes { number state repository { nameWithOwner } } }
      }
    }
    pullRequests(first: 30, states: OPEN, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes {
        number title state isDraft url reviewDecision headRefName updatedAt body
        author { login }
        reviewRequests(first: 10) { nodes { requestedReviewer { ... on User { login } } } }
        commits(last: 1) {
          nodes {
            commit {
              statusCheckRollup {
                contexts(first: 40) {
                  nodes {
                    ... on CheckRun { conclusion status }
                    ... on StatusContext { state }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}`;

function parseJson(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseClosingIssues(body) {
  const refs = [];
  for (const match of String(body ?? "").matchAll(/(?<![a-z])(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#(\d+)\b/gi)) {
    refs.push(Number(match[1]));
  }
  return [...new Set(refs)];
}

export class SourceCollector {
  constructor() {
    this.ghCache = new Map();
    this.repoCache = new Map();
    this.ghLogin = null;
    this.linearCache = { at: 0, value: { ok: true, error: null } };
    this.stateDirReady = false;
    this.lastStateRaw = null;
    this.stateWriteQueue = Promise.resolve();
    this.startupRecovered = false;
  }

  withStateLock(fn) {
    const task = this.stateWriteQueue.then(fn, fn);
    this.stateWriteQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  async ensureStateDir() {
    if (checking() || this.stateDirReady) return;
    await exec("mkdir", ["-p", STATE_DIR()], { timeout: 5000 });
    this.stateDirReady = true;
  }

  async readPersistedState() {
    if (checking()) return { state: null, raw: null, error: null };
    try {
      const raw = await readTextFile(STATE_PATH());
      this.lastStateRaw = raw;
      if (!raw) return { state: null, raw: null, error: null };
      const parsed = parseJson(raw);
      if (!parsed || typeof parsed !== "object") {
        return { state: null, raw, error: "state.json illisible (JSON invalide)" };
      }
      return { state: parsed, raw, error: null };
    } catch (err) {
      return { state: null, raw: null, error: String(err) };
    }
  }

  async writeMergedStateLocked(nextState, { expectedRaw, baseState, directDelivery } = {}) {
    try {
      await this.ensureStateDir();

      const applyMerge = (freshState) => {
        let incomingDeliveries = nextState.deliveries ?? {};
        let savedRecord = directDelivery ?? null;
        if (directDelivery) {
          const existing = freshState?.deliveries?.[directDelivery.itemId] ?? null;
          if (existing && (Number(directDelivery.updatedAt) || 0) <= (Number(existing.updatedAt) || 0)) {
            savedRecord = { ...directDelivery, updatedAt: (Number(existing.updatedAt) || 0) + 1 };
          }
          incomingDeliveries = { ...incomingDeliveries, [savedRecord.itemId]: savedRecord };
        }
        const merged = {
          ...nextState,
          deliveries: mergeDeliveries(freshState?.deliveries, incomingDeliveries),
        };
        return { merged, savedRecord };
      };

      const attemptWrite = async (freshRaw, freshState) => {
        const { merged, savedRecord } = applyMerge(freshState);
        const serialized = `${JSON.stringify(merged, null, 2)}\n`;
        if (serialized === freshRaw) {
          this.lastStateRaw = freshRaw;
          return { ok: true, state: merged, raw: freshRaw, record: savedRecord, error: null };
        }
        await writeTextFile(STATE_PATH(), serialized, freshRaw);
        this.lastStateRaw = serialized;
        return { ok: true, state: merged, raw: serialized, record: savedRecord, error: null };
      };

      let freshRaw = expectedRaw;
      let freshState = baseState;
      if (freshRaw === undefined || freshState === undefined || freshRaw !== this.lastStateRaw) {
        const freshRead = await this.readPersistedState();
        if (freshRead.error && freshRead.raw != null) {
          return { ok: false, state: null, raw: freshRead.raw, record: null, error: freshRead.error };
        }
        freshRaw = freshRead.raw;
        freshState = freshRead.state;
      }

      try {
        return await attemptWrite(freshRaw, freshState);
      } catch {
        const retryRead = await this.readPersistedState();
        if (retryRead.error && retryRead.raw != null) {
          return { ok: false, state: null, raw: retryRead.raw, record: null, error: retryRead.error };
        }
        return await attemptWrite(retryRead.raw, retryRead.state);
      }
    } catch (err) {
      return { ok: false, state: null, raw: null, record: null, error: String(err) };
    }
  }

  async recoverInterruptedDeliveries(nowMs = Date.now()) {
    if (checking()) return { ok: true, recoveredCount: 0, state: null, raw: null, error: null };
    return this.withStateLock(async () => {
      const read = await this.readPersistedState();
      if (read.error) return { ok: false, recoveredCount: 0, state: null, raw: read.raw, error: read.error };
      this.startupRecovered = true;
      if (!read.state) return { ok: true, recoveredCount: 0, state: null, raw: read.raw, error: null };
      const { state: recovered, recoveredCount } = recoverInterruptedDeliveries(read.state, nowMs);
      if (recoveredCount === 0) {
        return { ok: true, recoveredCount: 0, state: read.state, raw: read.raw, error: null };
      }
      const write = await this.writeMergedStateLocked(recovered, { expectedRaw: read.raw, baseState: read.state });
      return { ...write, recoveredCount };
    });
  }

  async writePersistedState(nextState, expectedRaw) {
    if (checking()) return { ok: true, state: nextState, raw: null, record: null, error: null };
    return this.withStateLock(() => this.writeMergedStateLocked(nextState, { expectedRaw }));
  }

  async saveDelivery(record) {
    if (checking()) return { ok: true, state: null, raw: null, record, error: null };
    return this.withStateLock(async () => {
      const read = await this.readPersistedState();
      if (read.error && read.raw != null) {
        return { ok: false, state: null, raw: read.raw, record: null, error: read.error };
      }
      const base = read.state ?? { schema: 1, updatedAt: Date.now(), openItems: [], deliveries: {} };
      const next = {
        ...base,
        updatedAt: Date.now(),
        deliveries: { ...(base.deliveries ?? {}), [record.itemId]: record },
      };
      return this.writeMergedStateLocked(next, {
        expectedRaw: read.raw,
        baseState: read.state,
        directDelivery: record,
      });
    });
  }

  async dismissOpenItem(itemId) {
    if (checking()) return { ok: true, state: null, raw: null, record: null, error: null };
    return this.withStateLock(async () => {
      const read = await this.readPersistedState();
      if (!read.state) return { ok: !read.error, state: null, raw: read.raw, record: null, error: read.error };
      const next = {
        ...read.state,
        updatedAt: Date.now(),
        openItems: (read.state.openItems ?? []).filter((x) => x.id !== itemId),
      };
      return this.writeMergedStateLocked(next, { expectedRaw: read.raw, baseState: read.state });
    });
  }

  async readInbox() {
    if (checking()) return { items: [], error: null };
    try {
      const raw = await readTextFile(INBOX_PATH());
      if (!raw) return { items: [], error: null };
      const parsed = parseJson(raw);
      if (!parsed || !Array.isArray(parsed.items)) {
        return { items: [], error: "inbox.json invalide (champ items manquant)" };
      }
      return { items: parsed.items, error: null };
    } catch (err) {
      return { items: [], error: String(err) };
    }
  }

  async resolveInboxItem(item, answer) {
    if (checking()) return { ok: false, error: "Mode check" };
    try {
      await this.ensureStateDir();
      const raw = await readTextFile(INBOX_PATH());
      const parsed = raw ? parseJson(raw) : { items: [] };
      const list = Array.isArray(parsed?.items) ? parsed.items : [];
      const targetSignal = item.signals?.find((s) => s.source === "inbox")?.signalId ?? "";
      const targetId = targetSignal.replace(/^inbox:/, "");
      const target = list.find((entry) => entry && String(entry.id) === targetId && isLocalTarget(entry) && !entry.resolved);
      if (!target) return { ok: false, error: "Demande locale introuvable ou déjà résolue." };
      const updated = list.map((entry) =>
        entry === target
          ? { ...entry, resolved: true, answer, resolvedAt: new Date().toISOString() }
          : entry,
      );
      const nextRaw = `${JSON.stringify({ items: updated }, null, 2)}\n`;
      await writeTextFile(INBOX_PATH(), nextRaw, raw);
      return { ok: true, error: null };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  }

  async collectUnreportedScreens(terminals) {
    if (checking()) return {};
    const checks = {};
    const candidates = terminals
      .filter((t) => isLocalId(t.address) && t.state === "live" && terminalStatus(t) === null)
      .slice(0, 8);
    await Promise.all(
      candidates.map(async (t) => {
        try {
          const res = await hc(["read", t.address, "--lines", "0"]);
          if (res.code === 0 && res.stdout) checks[t.address] = res.stdout;
        } catch {}
      }),
    );
    return checks;
  }

  async collectSupervisor() {
    if (checking()) return { data: null, error: null };
    try {
      const res = await exec("agent-supervisor", ["status", "--json"], { timeout: 8000 });
      if (res.code !== 0) {
        return { data: null, error: (res.stderr || res.stdout || `exit ${res.code}`).trim() };
      }
      const parsed = parseJson(res.stdout);
      if (!parsed) return { data: null, error: "Sortie JSON agent-supervisor invalide" };
      return { data: parsed, error: null };
    } catch (err) {
      return { data: null, error: String(err) };
    }
  }

  async resolveRepoForCwd(cwd) {
    if (checking() || !cwd) return null;
    if (this.repoCache.has(cwd)) return this.repoCache.get(cwd);
    try {
      const res = await exec("git", ["remote", "get-url", "origin"], { cwd, timeout: 4000 });
      if (res.code !== 0) {
        this.repoCache.set(cwd, null);
        return null;
      }
      const url = res.stdout.trim();
      const match = /github\.com[:/]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/i.exec(url);
      const repo = match ? match[1] : null;
      if (this.repoCache.size > 60) this.repoCache.clear();
      this.repoCache.set(cwd, repo);
      return repo;
    } catch {
      return null;
    }
  }

  async resolveGhLogin() {
    if (checking()) return null;
    if (this.ghLogin !== null) return this.ghLogin;
    try {
      const res = await exec("gh", ["api", "user", "--jq", ".login"], { timeout: 5000 });
      this.ghLogin = res.code === 0 ? res.stdout.trim() : "";
      return this.ghLogin;
    } catch {
      return "";
    }
  }

  async collectGithubForSpace(activeSpace, activeCwd) {
    if (checking() || activeSpace?.machine !== null) return { repo: null, prs: [], edges: [], error: null };
    const cwd = activeCwd || activeSpace?.folder;
    if (!cwd) return { repo: null, prs: [], edges: [], error: null };
    const repo = await this.resolveRepoForCwd(cwd);
    if (!repo) return { repo: null, prs: [], edges: [], error: null };

    const cached = this.ghCache.get(repo);
    const now = Date.now();
    if (cached && now - cached.at < GH_TTL_MS) return cached.value;

    const [owner, name] = repo.split("/");
    try {
      const [login, res] = await Promise.all([
        this.resolveGhLogin(),
        exec("gh", ["api", "graphql", "-F", `owner=${owner}`, "-F", `name=${name}`, "-f", `query=${GH_QUERY}`], {
          timeout: 10000,
        }),
      ]);
      if (res.code !== 0) {
        const error = (res.stderr || res.stdout || `gh exit ${res.code}`).trim();
        return { repo, prs: cached?.value?.prs ?? [], edges: cached?.value?.edges ?? [], error };
      }
      const payload = parseJson(res.stdout)?.data?.repository;
      if (!payload) {
        return { repo, prs: [], edges: [], error: "Réponse GitHub GraphQL vide" };
      }

      const edges = [];
      for (const issue of payload.issues?.nodes ?? []) {
        for (const blocker of issue.blockedBy?.nodes ?? []) {
          if (blocker.state !== "OPEN") continue;
          const bRepo = blocker.repository?.nameWithOwner ?? repo;
          edges.push({ blocker: `github:${bRepo}#${blocker.number}`, dependent: `github:${repo}#${issue.number}` });
        }
      }

      const prs = (payload.pullRequests?.nodes ?? []).map((pr) => {
        const contexts = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? [];
        const reviewers = (pr.reviewRequests?.nodes ?? [])
          .map((n) => n?.requestedReviewer?.login)
          .filter(Boolean);
        return {
          number: pr.number,
          title: pr.title,
          state: pr.state,
          isDraft: pr.isDraft,
          url: pr.url,
          reviewDecision: pr.reviewDecision,
          headRefName: pr.headRefName,
          updatedAt: pr.updatedAt,
          repository: repo,
          closes: parseClosingIssues(pr.body),
          isMine: Boolean(login && pr.author?.login === login),
          reviewRequestedFromMe: Boolean(login && reviewers.includes(login)),
          statusCheckRollup: contexts,
          machine: "local",
          worktree: cwd,
        };
      });

      const value = { repo, prs, edges, error: null };
      if (this.ghCache.size >= MAX_GH_CACHE) {
        const oldest = this.ghCache.keys().next().value;
        this.ghCache.delete(oldest);
      }
      this.ghCache.set(repo, { at: now, value });
      return value;
    } catch (err) {
      return { repo, prs: cached?.value?.prs ?? [], edges: cached?.value?.edges ?? [], error: String(err) };
    }
  }

  async checkLinearHealth() {
    if (checking()) return { ok: true, error: null };
    const now = Date.now();
    if (now - this.linearCache.at < LINEAR_TTL_MS) return this.linearCache.value;
    try {
      const res = await exec("linear", ["auth", "whoami"], { timeout: 5000 });
      const value = res.code === 0
        ? { ok: true, error: null }
        : { ok: false, error: (res.stderr || res.stdout || `linear exit ${res.code}`).trim() };
      this.linearCache = { at: now, value };
      return value;
    } catch (err) {
      const value = { ok: false, error: String(err) };
      this.linearCache = { at: now, value };
      return value;
    }
  }

  async collectAll({ terminals, spaces, panes, activeSpace, activeCwd }) {
    const local = localLayout(spaces, panes);
    const uniqueCwds = new Set([...local.panes.map((p) => p.cwd), ...local.spaces.map((s) => s.folder)].filter(Boolean));

    const [persisted, inbox, screenChecks, supervisor, github, linear, repoEntries] = await Promise.all([
      this.startupRecovered ? this.readPersistedState() : this.recoverInterruptedDeliveries(),
      this.readInbox(),
      this.collectUnreportedScreens(terminals),
      this.collectSupervisor(),
      this.collectGithubForSpace(activeSpace, activeCwd),
      this.checkLinearHealth(),
      Promise.all([...uniqueCwds].slice(0, 12).map(async (cwd) => [cwd, await this.resolveRepoForCwd(cwd)])),
    ]);

    const repoByCwd = Object.fromEntries(repoEntries.filter(([, repo]) => Boolean(repo)));
    return {
      persistedState: persisted.state,
      stateRaw: persisted.raw,
      stateError: persisted.error,
      inbox,
      screenChecks,
      supervisor,
      github,
      linear,
      repoByCwd,
    };
  }
}

export async function hcGetTerminal(address) {
  const res = await hc(["get", address, "--json"]);
  if (res.code !== 0) return null;
  return parseJson(res.stdout);
}

export async function hcSendTerminal(address, text, { force = false } = {}) {
  const args = ["send", "--json"];
  if (force) args.push("--force");
  args.push(address, text);
  const res = await hc(args);
  return { ...res, parsed: parseJson(res.stdout) };
}

export async function observeTerminalTransition(address, before, sleep, maxWaitMs = 6000) {
  const deadline = Date.now() + maxWaitMs;
  let last = null;
  while (Date.now() < deadline) {
    await sleep(600);
    last = await hcGetTerminal(address);
    if (last?.address !== address) return null;
    if (!last || last.state !== "live") return last;
    const state = typeof last.status === "string" ? last.status : last.status?.state ?? null;
    if ((last.turn ?? 0) > (before?.turn ?? 0)) return last;
    if (state === "working" && before?.status !== "working") return last;
    if (before?.status === "blocked" && state && state !== "blocked" && state !== "error") return last;
  }
  return last;
}

export async function runSupervisorResume(decisionId, answer) {
  return exec("agent-supervisor", ["resume-review", "--decision", decisionId, "--answer", answer], {
    timeout: 15000,
  });
}

export function openExternalUrl(url, platform) {
  if (!url) return;
  const cmd = platform === "macos" ? "open" : "xdg-open";
  exec(cmd, [url], { timeout: 5000 }).catch(() => {});
}

const POLL_MS = 15000;

export default class Interventions extends View {
  init(_props, cx) {
    this.collector = new SourceCollector();
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.replyInput = TextareaState.new({ placeholder: "Votre réponse…" });
    this.replyInput.set_rows(3);
    this.replyInput.on("submit", (_e, cx) => this.submitActiveReply(cx, false));

    this.foldedSections = new Set();
    this.expandedSignals = new Set();
    this.dismissedIds = new Set();
    this.replyingId = null;
    this.busyId = null;
    this.feedback = {};
    this.snapshot = null;
    this.loading = false;
    this.refreshPending = false;
    this.badged = null;
    this.polling = false;

    if (checking()) return;

    this.startPolling(cx);
    this.refresh(cx);

    cx.spawn(async (cx) => {
      for (;;) {
        const cmd = await nextCommand();
        if (cmd === "toggle") run("layout.toggle", { id: "interventions" });
        else if (cmd === "refresh") this.refresh(cx);
        else if (cmd === "focus") this.handle.focus();
        else if (cmd === "focus-next") this.focusNextUrgent();
        cx.notify();
      }
    });
  }

  close() {
    this.replyInput?.release?.();
    if (!checking()) setBadge(null);
  }

  startPolling(cx) {
    if (this.polling || checking()) return;
    this.polling = true;
    cx.timer.after(POLL_MS, (cx) => {
      this.polling = false;
      if (window()?.visible === false) return;
      this.startPolling(cx);
      this.refresh(cx);
    });
  }

  computeModel(collected = this.snapshot) {
    const view = buildInterventionsView({
      terminals: terminals(),
      agents: agents(),
      spaces: spaces(),
      panes: panes(),
      machines: machines(),
      screenChecks: collected?.screenChecks ?? {},
      repoByCwd: collected?.repoByCwd ?? {},
      supervisor: collected?.supervisor ?? null,
      github: collected?.github ?? null,
      linear: collected?.linear ?? null,
      inbox: collected?.inbox ?? null,
      persistedState: collected?.persistedState ?? null,
      stateError: collected?.stateError ?? null,
      nowMs: Date.now(),
    });
    if (!checking() && view.actionableCount !== this.badged) {
      this.badged = view.actionableCount;
      setBadge(view.actionableCount > 0 ? String(view.actionableCount) : null);
    }
    return view;
  }

  refresh(cx) {
    if (checking()) return;
    if (this.loading) {
      this.refreshPending = true;
      return;
    }
    this.loading = true;
    cx.notify();
    const allSpaces = spaces();
    const f = focused();
    const activeSpace = allSpaces.find((s) => f?.space ? s.id === f.space : s.active);
    const activeCwd = f?.terminal && isLocalId(f.terminal) ? f.cwd : null;
    const termSnap = terminals();
    const paneSnap = panes();

    cx.spawn(async (cx) => {
      try {
        const collected = await this.collector.collectAll({
          terminals: termSnap,
          spaces: allSpaces,
          panes: paneSnap,
          activeSpace,
          activeCwd,
        });
        const existingDeliveries = this.snapshot?.persistedState?.deliveries;
        if (existingDeliveries) {
          const basePersisted = collected.persistedState ?? { schema: 1, updatedAt: Date.now(), openItems: [], deliveries: {} };
          collected.persistedState = {
            ...basePersisted,
            deliveries: mergeDeliveries(existingDeliveries, basePersisted.deliveries),
          };
        }
        if (this.dismissedIds.size > 0 && collected.persistedState?.openItems) {
          collected.persistedState = {
            ...collected.persistedState,
            openItems: collected.persistedState.openItems.filter((x) => !this.dismissedIds.has(x.id)),
          };
        }
        this.snapshot = collected;
        const view = this.computeModel(collected);
        const writeRes = await this.collector.writePersistedState(view.nextPersistedState, collected.stateRaw);
        if (writeRes?.ok && writeRes.state) {
          for (const id of [...this.dismissedIds]) {
            if (!writeRes.state.openItems?.some((x) => x.id === id)) this.dismissedIds.delete(id);
          }
          this.snapshot = { ...collected, persistedState: writeRes.state, stateRaw: writeRes.raw };
          this.computeModel(this.snapshot);
        }
      } finally {
        this.loading = false;
        const rerun = this.refreshPending;
        this.refreshPending = false;
        cx.notify();
        if (rerun) this.refresh(cx);
      }
    });
  }

  focusItemTarget(item) {
    if (!isLocalTarget(item)) return false;
    const refs = item?.refs ?? {};
    if (refs.terminal) {
      if (!terminals().some((t) => t.address === refs.terminal && t.state === "live")) return false;
      const attached = panes().some((p) => p.terminal === refs.terminal);
      run(attached ? "pane.focus" : "terminal.peek", { terminal: refs.terminal });
      return true;
    }
    const local = localLayout(spaces(), panes());
    if (refs.pane && local.panes.some((p) => p.pane === refs.pane)) {
      run("pane.focus", { pane: refs.pane });
      return true;
    }
    if (!refs.pane && refs.space && local.spaces.some((s) => s.id === refs.space)) {
      run("space.select", { id: refs.space });
      return true;
    }
    return false;
  }

  focusNextUrgent() {
    const view = this.computeModel();
    const next = view.allItems.find((i) => i.category !== "external_wait");
    if (next) this.focusItemTarget(next);
  }

  openReplyComposer(item, cx) {
    this.replyingId = item.id;
    this.replyInput.set_value("");
    this.replyInput.focus();
    cx.notify();
  }

  closeReplyComposer(cx) {
    this.replyingId = null;
    this.replyInput.blur();
    cx.notify();
  }

  submitActiveReply(cx, allowRetry = false) {
    if (!this.replyingId) return;
    const view = this.computeModel();
    const item = view.allItems.find((x) => x.id === this.replyingId);
    if (!item) return;
    this.runReply(item, this.replyInput.value(), cx, allowRetry);
  }

  runReply(item, answer, cx, allowRetry = false) {
    if (this.busyId || checking()) return;
    this.busyId = item.id;
    this.feedback[item.id] = "Traitement en cours…";
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const freshRead = await this.collector.readPersistedState();
        const latestDeliveries = mergeDeliveries(
          this.snapshot?.persistedState?.deliveries,
          freshRead?.state?.deliveries,
        );
        const result = await executeReply({
          item,
          answer,
          deliveries: latestDeliveries,
          allowRetry,
          runners: {
            focusTerminal: async (target) => this.focusItemTarget(target),
            hcGet: hcGetTerminal,
            hcSend: hcSendTerminal,
            observeTerminal: (address, before) => observeTerminalTransition(address, before, (ms) => cx.sleep(ms)),
            resumeSupervisor: runSupervisorResume,
            resolveInbox: (target, text) => this.collector.resolveInboxItem(target, text),
            saveDelivery: async (record) => {
              const saveRes = await this.collector.saveDelivery(record);
              const savedRecord = saveRes?.record ?? record;
              if (this.snapshot) {
                this.snapshot.persistedState = saveRes?.state ?? {
                  ...(this.snapshot.persistedState ?? { schema: 1, updatedAt: Date.now(), openItems: [], deliveries: {} }),
                  deliveries: mergeDeliveries(this.snapshot.persistedState?.deliveries, { [savedRecord.itemId]: savedRecord }),
                };
              }
              cx.notify();
            },
          },
        });
        this.feedback[item.id] = result.detail;
        if (result.ok && item.replyRoute !== "cli_focus") {
          this.replyingId = null;
          this.replyInput.set_value("");
          this.replyInput.blur();
        }
      } catch (err) {
        this.feedback[item.id] = String(err);
      } finally {
        this.busyId = null;
        this.refresh(cx);
        cx.notify();
      }
    });
  }

  dismissPersistedItem(item, cx) {
    if (checking()) return;
    this.dismissedIds.add(item.id);
    cx.spawn(async (cx) => {
      const res = await this.collector.dismissOpenItem(item.id);
      if (res?.ok && res.state && this.snapshot) {
        this.snapshot.persistedState = res.state;
      }
      this.refresh(cx);
      cx.notify();
    });
  }

  pill(t, text, color, bg = null, onClick = null, id = null) {
    let el = div()
      .flex_none()
      .px(6)
      .py(2)
      .rounded(5)
      .text_size(10.5)
      .font_medium()
      .text_color(color)
      .bg(bg ?? `${color}22`)
      .child(text);
    if (id) el = el.id(id);
    if (onClick) {
      el = el.cursor_pointer().hover((s) => s.opacity(0.85)).on_click((_e, cx) => onClick(cx));
    }
    return el;
  }

  actionButton(t, id, label, primary, disabled, onClick) {
    return div()
      .id(id)
      .h(26)
      .px(10)
      .flex()
      .flex_none()
      .items_center()
      .rounded(6)
      .text_size(11.5)
      .font_medium()
      .bg(disabled ? t.raised : primary ? t.solid : t.raised)
      .text_color(disabled ? t.dim : primary ? t.solid_foreground : t.foreground)
      .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => onClick(cx)))
      .child(label);
  }

  deliveryBadge(t, delivery) {
    if (!delivery?.state) return null;
    const label = DELIVERY_LABELS[delivery.state] ?? delivery.state;
    const color =
      delivery.state === DELIVERY_STATES.APPLIED
        ? t.done
        : delivery.state === DELIVERY_STATES.SENT || delivery.state === DELIVERY_STATES.SENDING
          ? t.working
          : t.blocked;
    return this.pill(t, label, color);
  }

  renderCard(t, item, cx) {
    const platform = window()?.platform ?? "macos";
    const refs = item.refs ?? {};
    const isReplying = this.replyingId === item.id;
    const isBusy = this.busyId === item.id;
    const signalsOpen = this.expandedSignals.has(item.id);
    const hasTerminal = !item.terminalUnavailable && Boolean(refs.terminal || refs.pane || refs.space);
    const delState = item.delivery?.state ?? null;
    const note = this.feedback[item.id] ?? item.delivery?.detail ?? null;
    const accent =
      item.category === "validation" || item.category === "human_action"
        ? t.blocked
        : item.category === "decision"
          ? t.accent
          : t.muted;

    const metaRow = (label, value, color = t.foreground) =>
      h_flex()
        .gap(6)
        .items_start()
        .text_size(11.5)
        .child(div().flex_none().w(92).text_color(t.dim).child(label))
        .child(div().flex_1().min_w(0).text_color(color).child(value));

    const canInlineReply =
      (item.replyRoute === "hc_send" && !item.terminalUnavailable)
      || item.replyRoute === "supervisor_resume"
      || item.replyRoute === "inbox_resolve";

    return v_flex()
      .id(`card-${item.id}`)
      .p(10)
      .gap(6)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(div().flex_1().min_w(0).font_semibold().text_size(12.5).text_color(t.foreground).child(item.title))
          .when(Boolean(item.delivery), (el) => el.child(this.deliveryBadge(t, item.delivery))),
      )
      .when(Boolean(item.summary) && item.summary !== item.title, (el) =>
        el.child(div().text_size(11.5).text_color(t.muted).child(item.summary)),
      )
      .child(
        v_flex()
          .gap(3)
          .pt(2)
          .child(metaRow("Recommandé", item.recommendedChoice, t.foreground))
          .child(metaRow("Impact produit", item.productImpact, t.muted))
          .child(metaRow("Coût d’attente", item.waitCost, accent))
          .when(item.unblocksDirect.length > 0, (el) =>
            el.child(metaRow("Débloque", item.unblocksDirect.join(", "), t.foreground)),
          )
          .when(item.unblocksIndirect.length > 0, (el) =>
            el.child(metaRow("Indirects", item.unblocksIndirect.join(", "), t.dim)),
          ),
      )
      .child(
        h_flex()
          .gap(5)
          .flex_wrap()
          .pt(2)
          .when(item.terminalUnavailable, (el) => el.child(this.pill(t, "Terminal indisponible · demande conservée", t.blocked, t.raised)))
          .when(Boolean(refs.ticket), (el) =>
            el.child(
              this.pill(
                t,
                `Ticket ${refs.ticket.label}`,
                t.accent,
                null,
                refs.ticket.url ? () => openExternalUrl(refs.ticket.url, platform) : null,
                `ticket-${item.id}`,
              ),
            ),
          )
          .when(Boolean(refs.worktree), (el) =>
            el.child(
              this.pill(
                t,
                `Worktree: ${refs.branch || refs.worktree.split("/").pop()}`,
                t.foreground,
                t.raised,
                hasTerminal ? () => this.focusItemTarget(item) : null,
                `wt-${item.id}`,
              ),
            ),
          )
          .when(Boolean(refs.pr), (el) =>
            el.child(
              this.pill(
                t,
                refs.pr.label,
                t.accent,
                null,
                refs.pr.url ? () => openExternalUrl(refs.pr.url, platform) : null,
                `pr-${item.id}`,
              ),
            ),
          )
          .when(Boolean(refs.ci), (el) =>
            el.child(
              this.pill(
                t,
                `CI: ${refs.ci.state}`,
                refs.ci.state === "FAIL" ? t.blocked : refs.ci.state === "PASS" ? t.done : t.working,
                null,
                refs.ci.url ? () => openExternalUrl(refs.ci.url, platform) : null,
                `ci-${item.id}`,
              ),
            ),
          ),
      )
      .when(item.signals.length > 1, (el) =>
        el.child(
          v_flex()
            .gap(4)
            .pt(2)
            .child(
              div()
                .id(`signals-toggle-${item.id}`)
                .text_size(11)
                .text_color(t.muted)
                .cursor_pointer()
                .hover((s) => s.text_color(t.foreground))
                .on_click((_e, cx) => {
                  if (signalsOpen) this.expandedSignals.delete(item.id);
                  else this.expandedSignals.add(item.id);
                  cx.notify();
                })
                .child(`${signalsOpen ? "▾" : "▸"} Signaux regroupés (${item.signals.length})`),
            )
            .when(signalsOpen, (box) =>
              box.children(
                item.signals.map((sig) =>
                  div()
                    .pl(10)
                    .text_size(11)
                    .text_color(t.dim)
                    .child(`• [${sig.source}] ${sig.title}`),
                ),
              ),
            ),
        ),
      )
      .when(Boolean(note), (el) =>
        el.child(
          div()
            .text_size(11)
            .text_color(delState === DELIVERY_STATES.APPLIED ? t.done : t.blocked)
            .child(note),
        ),
      )
      .when(isReplying && canInlineReply, (el) =>
        el.child(
          v_flex()
            .gap(6)
            .pt(4)
            .child(
              div()
                .p(6)
                .rounded(6)
                .bg(t.background)
                .border_1()
                .border_color(t.accent)
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .child(Textarea.new(this.replyInput).w_full().h(52).text_size(12).text_color(t.foreground)),
            )
            .child(
              h_flex()
                .gap(6)
                .child(
                  this.actionButton(t, `send-${item.id}`, isBusy ? "Envoi…" : "Envoyer", true, isBusy, (cx) =>
                    this.submitActiveReply(cx, false),
                  ),
                )
                .child(
                  this.actionButton(t, `cancel-${item.id}`, "Annuler", false, isBusy, (cx) =>
                    this.closeReplyComposer(cx),
                  ),
                ),
            ),
        ),
      )
      .child(
        h_flex()
          .gap(6)
          .pt(2)
          .when(item.replyRoute === "cli_focus" && hasTerminal, (el) =>
            el.child(
              this.actionButton(t, `join-${item.id}`, "Rejoindre la CLI", true, isBusy, () =>
                this.focusItemTarget(item),
              ),
            ),
          )
          .when(canInlineReply && !isReplying && delState !== DELIVERY_STATES.APPLIED && delState !== DELIVERY_STATES.SENT, (el) =>
            el.child(
              this.actionButton(t, `reply-${item.id}`, "Répondre", true, isBusy, (cx) =>
                this.openReplyComposer(item, cx),
              ),
            ),
          )
          .when(delState === DELIVERY_STATES.UNCERTAIN && canInlineReply, (el) =>
            el.child(
              this.actionButton(t, `retry-${item.id}`, "Confirmer renvoi", false, isBusy, (cx) =>
                this.runReply(item, item.delivery?.answer ?? this.replyInput.value(), cx, true),
              ),
            ),
          )
          .when(item.replyRoute !== "cli_focus" && hasTerminal, (el) =>
            el.child(
              this.actionButton(t, `open-cli-${item.id}`, "Ouvrir la CLI", false, false, () =>
                this.focusItemTarget(item),
              ),
            ),
          )
          .when(item.persistedOnly, (el) =>
            el.child(
              this.actionButton(t, `dismiss-${item.id}`, "Archiver", false, isBusy, (cx) =>
                this.dismissPersistedItem(item, cx),
              ),
            ),
          ),
      );
  }

  renderSection(t, section, cx) {
    const folded = this.foldedSections.has(section.id);
    const count = section.items.length;
    const tint =
      section.id === "external_wait"
        ? t.muted
        : count > 0
          ? section.id === "decision"
            ? t.accent
            : t.blocked
          : t.dim;

    return v_flex()
      .gap(6)
      .child(
        h_flex()
          .id(`sec-${section.id}`)
          .h(26)
          .px(6)
          .gap(6)
          .items_center()
          .rounded(6)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            if (folded) this.foldedSections.delete(section.id);
            else this.foldedSections.add(section.id);
            cx.notify();
          })
          .child(div().text_size(11).text_color(t.dim).child(folded ? "▸" : "▾"))
          .child(div().text_size(11.5).font_semibold().text_color(tint).child(section.label))
          .child(div().text_size(11).text_color(t.dim).child(String(count))),
      )
      .when(!folded && count > 0, (el) =>
        el.child(v_flex().gap(8).children(section.items.map((item) => this.renderCard(t, item, cx)))),
      );
  }

  render(cx) {
    if (!checking() && window()?.visible !== false && !this.polling) {
      this.startPolling(cx);
    }
    const t = theme();
    const view = this.computeModel();

    return v_flex()
      .id("interventions-root")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .text_color(t.foreground)
      .text_size(12.5)
      .track_focus(this.handle)
      .child(
        h_flex()
          .h(38)
          .px(12)
          .gap(8)
          .flex_none()
          .items_center()
          .border_b(1)
          .border_color(t.border)
          .child(div().font_semibold().text_size(13).child("Interventions · ce Mac"))
          .child(
            this.pill(
              t,
              String(view.actionableCount),
              view.actionableCount > 0 ? t.blocked : t.done,
            ),
          )
          .child(div().flex_1())
          .child(
            div()
              .id("interventions-refresh")
              .px(7)
              .py(3)
              .rounded(5)
              .text_size(11.5)
              .text_color(t.muted)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => this.refresh(cx))
              .child(this.loading ? "Actualisation…" : "Actualiser"),
          )
          .child(
            div()
              .id("interventions-hide")
              .size(22)
              .flex()
              .items_center()
              .justify_center()
              .rounded(5)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(() => run("layout.hide", { id: "interventions" }))
              .child(svg("mods/workspace-chrome/x.svg").size(13)),
          ),
      )
      .child(
        v_flex()
          .id("interventions-body")
          .flex_1()
          .min_h(0)
          .p(10)
          .gap(10)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.scroll)
          .when(view.unavailableSources.length > 0, (el) =>
            el.child(
              v_flex()
                .id("unavailable-sources")
                .p(9)
                .gap(4)
                .rounded(8)
                .bg(`${t.blocked}18`)
                .border_1()
                .border_color(`${t.blocked}44`)
                .child(
                  h_flex()
                    .items_center()
                    .justify_between()
                    .child(
                      div()
                        .font_semibold()
                        .text_size(11.5)
                        .text_color(t.blocked)
                        .child(`Sources indisponibles (${view.unavailableSources.length})`),
                    )
                    .child(
                      div()
                        .id("retry-sources")
                        .text_size(11)
                        .text_color(t.foreground)
                        .cursor_pointer()
                        .hover((s) => s.opacity(0.8))
                        .on_click((_e, cx) => this.refresh(cx))
                        .child("Réessayer"),
                    ),
                )
                .children(
                  view.unavailableSources.map((src) =>
                    div()
                      .text_size(11)
                      .text_color(t.muted)
                      .child(`• ${src.source} : ${src.reason}`),
                  ),
                ),
            ),
          )
          .when(Boolean(view.emptyBanner), (el) =>
            el.child(
              v_flex()
                .id("empty-banner")
                .p(10)
                .gap(2)
                .rounded(8)
                .bg(`${t.done}14`)
                .border_1()
                .border_color(`${t.done}33`)
                .child(div().font_semibold().text_size(12).text_color(t.done).child(view.emptyBanner))
                .when(
                  view.sections.find((s) => s.id === "external_wait")?.items.length > 0,
                  (box) =>
                    box.child(
                      div()
                        .text_size(11)
                        .text_color(t.muted)
                        .child("Les attentes externes restent consultables ci-dessous sans action requise."),
                    ),
                ),
            ),
          )
          .children(view.sections.map((section) => this.renderSection(t, section, cx))),
      );
  }
}
