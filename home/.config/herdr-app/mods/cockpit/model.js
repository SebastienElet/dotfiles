export const STALE_MS = 15 * 60 * 1000;

export const TABS = [
  { id: "arbitrer", label: "Arbitrer" },
  { id: "file", label: "File" },
  { id: "tickets", label: "Tickets" },
  { id: "prs", label: "PRs" },
];

export const TEMPLATES = ["agy", "codex", "claude"];

export const CATEGORY_ORDER = ["decision", "human_action", "validation", "external_wait"];

export const CATEGORY_META = {
  decision: { id: "decision", label: "Décisions prêtes", actionable: true },
  human_action: { id: "human_action", label: "Actions humaines", actionable: true },
  validation: { id: "validation", label: "Validations", actionable: true },
  external_wait: { id: "external_wait", label: "Attentes externes", actionable: false },
};

export const DELIVERY_RANK = {
  none: 0,
  sending: 2,
  stale: 3,
  uncertain: 3,
  sent: 4,
  applied: 5,
};

export const SOURCE_ICONS = {
  github: "mods/cockpit/icons/github.svg",
  linear: "mods/cockpit/icons/linear.svg",
  bitbucket: "mods/cockpit/icons/bitbucket.svg",
  hc: "mods/cockpit/icons/hc.svg",
  inbox: "mods/cockpit/icons/inbox.svg",
  refresh: "mods/cockpit/icons/refresh.svg",
};

const GITHUB_ISSUE_RE = /^github:[^/]+\/[^/]+\/issues\/([1-9][0-9]*)$/;
const PULL_REQUEST_RE = /^(?:github|bitbucket):[^/]+\/[^/]+\/(?:pull|pull-requests)\/([1-9][0-9]*)$/;
const LINEAR_RE = /^linear:([A-Z][A-Z0-9]*-[1-9][0-9]*)$/;
const ARBITRATE_RE = /^arbitrate:([^/]+\/[^/]+)$/;

export function shortRepo(repo) {
  const value = String(repo ?? "");
  const slash = value.lastIndexOf("/");
  return slash >= 0 ? value.slice(slash + 1) : value;
}

export function shortKeyFromWorkId(workId) {
  const value = String(workId ?? "");
  const issueMatch = GITHUB_ISSUE_RE.exec(value);
  if (issueMatch) return `#${issueMatch[1]}`;
  const prMatch = PULL_REQUEST_RE.exec(value);
  if (prMatch) return `PR #${prMatch[1]}`;
  const linearMatch = LINEAR_RE.exec(value);
  if (linearMatch) return linearMatch[1];
  const arbMatch = ARBITRATE_RE.exec(value);
  if (arbMatch) return `Arbitrage ${shortRepo(arbMatch[1])}`;
  const colon = value.indexOf(":");
  return colon >= 0 ? value.slice(colon + 1) : value;
}

export function prWorkIdForTicket(ticket) {
  if (!ticket?.pr?.number || !ticket.repo) return null;
  const prUrl = String(ticket.pr.url ?? "");
  return prUrl.includes("bitbucket.org")
    ? `bitbucket:${ticket.repo}/pull-requests/${ticket.pr.number}`
    : `github:${ticket.repo}/pull/${ticket.pr.number}`;
}

export function buildWorkIndex(state) {
  const index = new Map();
  const add = (workId, key, title) => {
    if (typeof workId !== "string" || workId.length === 0 || index.has(workId)) return;
    index.set(workId, { key: key || shortKeyFromWorkId(workId), title: title || null });
  };
  for (const ticket of state?.tickets ?? []) {
    if (ticket) add(ticket.work_id, ticket.key, ticket.title);
  }
  for (const review of state?.reviews ?? []) {
    if (review) add(review.work_id, review.number != null ? `PR #${review.number}` : null, review.title);
  }
  for (const pr of state?.my_pull_requests ?? []) {
    if (pr) add(pr.work_id, pr.number != null ? `PR #${pr.number}` : null, pr.title);
  }
  for (const entry of state?.queue ?? []) {
    if (entry) add(entry.work_id, null, entry.title);
  }
  for (const ticket of state?.tickets ?? []) {
    const prWorkId = prWorkIdForTicket(ticket);
    if (!prWorkId) continue;
    add(prWorkId, `PR #${ticket.pr.number}`, ticket.title);
  }
  return index;
}

export function shortSha(sha) {
  return typeof sha === "string" && sha.length >= 7 ? sha.slice(0, 7) : "—";
}

export function formatAge(iso, nowMs) {
  if (!iso) return "jamais";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "—";
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 60) return `${diffSec} s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH} h ${diffMin % 60} m`;
  return `${Math.floor(diffH / 24)} j`;
}

export function cleanText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

export function formatBodyText(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function oneLine(value, maxLen = 140) {
  const clean = cleanText(value);
  return clean.length <= maxLen ? clean : `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

export function formatWorkRef(workId, sameRepo = null) {
  const raw = String(workId ?? "").trim();
  const gh = raw.match(/^github:([^/]+\/[^/]+)\/(?:issues|pull)\/(\d+)$/);
  if (gh) {
    const [, repo, num] = gh;
    return sameRepo && repo === sameRepo ? `#${num}` : `${shortRepo(repo)}#${num}`;
  }
  const bb = raw.match(/^bitbucket:([^/]+\/[^/]+)\/pull-requests\/(\d+)$/);
  if (bb) {
    const [, repo, num] = bb;
    return sameRepo && repo === sameRepo ? `#${num}` : `${shortRepo(repo)}#${num}`;
  }
  const linear = raw.match(/^linear:(.+)$/);
  if (linear) return linear[1];
  return raw;
}

export function stripKeyPrefix(title, key) {
  const clean = cleanText(title);
  if (!key) return clean;
  const escaped = String(key).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return clean.replace(new RegExp(`^${escaped}(?:\\s*[·:\\-–]\\s*|\\s+)`), "").trim() || clean;
}

export function formatInterventionTitle(item, keyText) {
  const base = stripKeyPrefix(item?.title, keyText);
  return base
    .replace(/\s*\(((?:github|bitbucket|linear):[^)\s]+)\)/g, (_m, ref) => ` · ${formatWorkRef(ref, item?.repo)}`)
    .replace(/(?:github|bitbucket):[^/\s]+\/[^/\s]+\/(?:issues|pull|pull-requests)\/\d+/g, (ref) =>
      formatWorkRef(ref, item?.repo),
    );
}

export function extractProductContext(body) {
  const clean = cleanText(body).replace(/`/g, "");
  if (!clean) return null;
  const beforeOptions = clean.split(/\s+A\s*(?:\([^)]*\))?\s*:/)[0].trim();
  const withoutDate = beforeOptions.replace(/^\d{4}-\d{2}-\d{2}\.?\s*/, "").trim();
  return withoutDate || null;
}

export function isRedundantRunBody(item) {
  const body = cleanText(item?.body);
  if (!body) return true;
  const match = /^Run\s+\S+\s+\([^)]*\)\s*:\s*(.*)$/.exec(body);
  if (!match) return false;
  const detail = match[1].trim();
  return detail.length === 0 || cleanText(item?.title).includes(detail);
}

export function parseState(text) {
  if (text === null || text === undefined) return { kind: "missing", state: null, error: null };
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== "object" || data.v !== 1) {
      return { kind: "invalid", state: null, error: "Version de state.json non prise en charge" };
    }
    return { kind: "ready", state: data, error: null };
  } catch (err) {
    return { kind: "invalid", state: null, error: oneLine(err?.message ?? String(err), 120) };
  }
}

const OPTIMISTIC_REPO_KEY_RE = /^repo\.([^/]+\/.+)\.(max_active|auto_tickets|auto_review|auto_rebase|auto_merge)$/;

export function applyOptimisticConfig(state, pendingConfig) {
  if (!state || !pendingConfig) return state;
  const { key, value } = pendingConfig;
  if (key === "paused") {
    return { ...state, paused: Boolean(value) };
  }
  if (key === "max_active") {
    if (!state.capacity) return state;
    return {
      ...state,
      capacity: {
        ...state.capacity,
        max_active: value,
      },
    };
  }
  const match = OPTIMISTIC_REPO_KEY_RE.exec(key);
  if (match) {
    const [, repo, field] = match;
    const repoCap = state.capacity?.repos?.[repo];
    if (repoCap) {
      if (field === "auto_review" && (repoCap.public || repoCap.trusted === false)) return state;
      if (field === "auto_rebase" && repoCap.trusted === false) return state;
      if (field === "auto_merge" && repoCap.forge === "bitbucket") return state;
      return {
        ...state,
        capacity: {
          ...state.capacity,
          repos: {
            ...state.capacity.repos,
            [repo]: {
              ...repoCap,
              [field]: value,
            },
          },
        },
      };
    }
  }
  return state;
}

export function mergeDeliveryState(serverState, localRecord) {
  const server = serverState || "none";
  if (!localRecord) return server;
  if (localRecord.state === "sending" && server === "none") return "sending";
  if (server === "applied" || localRecord.state === "applied") return "applied";
  const serverRank = DELIVERY_RANK[server] ?? 0;
  const localRank = DELIVERY_RANK[localRecord.state] ?? 0;
  return localRank >= serverRank ? localRecord.state : server;
}

export function runById(state) {
  const map = new Map();
  for (const run of state?.runs ?? []) {
    if (run && typeof run.run_id === "string") map.set(run.run_id, run);
  }
  return map;
}

export function isLostRun(run, liveTerminalIds, hcOk) {
  if (!run) return false;
  if (run.state === "lost") return true;
  if (!hcOk) return false;
  if ((run.state === "active" || run.state === "launching") && run.terminal_id) {
    return !liveTerminalIds.has(run.terminal_id);
  }
  return false;
}

export function isSourceDown(state, repo, kind) {
  const entry = state?.sources?.repos?.[repo]?.[kind];
  return Boolean(entry && entry.ok === false);
}

export function isReviewActionable(review) {
  if (!review || review.is_draft) return false;
  return !review.verdict || review.verdict.sha !== review.head_sha;
}

export function prFixReasons(pr) {
  if (!pr || typeof pr !== "object") return [];
  const reasons = [];
  if (pr.mergeable === "conflicting") reasons.push("Conflit");
  if (pr.codex_review === "findings") reasons.push("Codex");
  const unresolved =
    typeof pr.unresolved_threads === "number" && Number.isFinite(pr.unresolved_threads)
      ? Math.max(0, Math.floor(pr.unresolved_threads))
      : 0;
  if (unresolved > 0) reasons.push(`${unresolved} comm.`);
  if (pr.ci === "fail") reasons.push("CI ✕");
  const decision = pr.review_decision ?? pr.review;
  if (decision === "changes-needed") reasons.push("Corrections demandées");
  return reasons;
}

export function isPrFixable(pr) {
  return prFixReasons(pr).length > 0;
}

export function formatFixSummaryForPrompt(pr) {
  const reasons = prFixReasons(pr);
  if (reasons.length > 0) return reasons.join(" · ");
  return pr?.ci ?? "voir la forge";
}

export function findLinkedTicketForPr(state, prWorkId) {
  if (!prWorkId) return null;
  return (state?.tickets ?? []).find((item) => prWorkIdForTicket(item) === prWorkId) ?? null;
}

export function findLinkedMyPrForTicket(state, ticket) {
  const prWorkId = prWorkIdForTicket(ticket);
  if (!prWorkId) return null;
  return (state?.my_pull_requests ?? []).find((item) => item.work_id === prWorkId) ?? null;
}

export function effectiveTicketPr(state, ticket) {
  if (!ticket?.pr) return null;
  const linked = findLinkedMyPrForTicket(state, ticket);
  return {
    ...ticket.pr,
    mergeable: ticket.pr.mergeable ?? linked?.mergeable,
    unresolved_threads: ticket.pr.unresolved_threads ?? linked?.unresolved_threads,
  };
}

export function normalizeTerminalStatus(status) {
  if (typeof status === "string") return status;
  if (status && typeof status === "object" && typeof status.state === "string") {
    return status.state;
  }
  return null;
}

export function isRunActive(run, liveIds, hcOk) {
  if (!run) return false;
  if (run.state !== "active" && run.state !== "launching" && run.state !== "reserved") return false;
  return !isLostRun(run, liveIds, hcOk);
}

function findActiveRunIn(state, runs, liveIds, hcOk, workIds, runId = null) {
  const fromId = runId ? runs.get(runId) : null;
  if (isRunActive(fromId, liveIds, hcOk)) return fromId;
  const ids = Array.isArray(workIds) ? workIds.filter(Boolean) : [workIds].filter(Boolean);
  if (ids.length === 0) return null;
  return (
    (state?.runs ?? []).find(
      (r) => ids.includes(r.work_id) && isRunActive(r, liveIds, hcOk),
    ) ?? null
  );
}

export function findActiveRun(vm, workIds, runId = null) {
  if (!vm) return null;
  return findActiveRunIn(vm.state, vm.runs, vm.liveIds, !vm.hcDown, workIds, runId);
}

export function launchBlockReason(vm, spec) {
  if (!vm) return "État indisponible";
  if (!spec || typeof spec !== "object") return "Cible indisponible";
  const { repo, sourceKind, blockedBy, activeRun } = spec;
  if (!repo || !sourceKind) return "Cible incomplète";
  if (!Array.isArray(blockedBy) || activeRun === undefined) {
    return "Prérequis de lancement non vérifiés";
  }
  if (vm.stale) return "État obsolète (> 15 min)";
  if (vm.hcDown) return "Herdr Core indisponible";
  if (isSourceDown(vm.state, repo, sourceKind)) return "Source en erreur";
  if (blockedBy.length > 0) return `Dépendance ouverte (${blockedBy.length})`;
  if (isRunActive(activeRun, vm.liveIds, !vm.hcDown)) {
    return "Déjà en cours";
  }
  const cap = vm.state.capacity;
  if ((cap?.active ?? 0) >= (cap?.max_active ?? 0)) {
    return `Cap ce Mac atteint (${cap?.active ?? 0}/${cap?.max_active ?? 0})`;
  }
  const repoCap = cap?.repos?.[repo];
  if (repoCap && repoCap.active >= repoCap.max_active) {
    return `Cap ${shortRepo(repo)} atteint (${repoCap.active}/${repoCap.max_active})`;
  }
  return null;
}

export function ticketLaunchBlockReason(vm, ticket) {
  if (!ticket) return "Ticket introuvable";
  return launchBlockReason(vm, {
    repo: ticket.repo,
    sourceKind: "tracker",
    blockedBy: ticket.blocked_by,
    activeRun: findActiveRun(vm, [ticket.work_id], ticket.run_id),
  });
}

export function fixLaunchBlockReason(vm, ticket) {
  if (!ticket?.pr) return "PR à corriger introuvable";
  const prWorkId = prWorkIdForTicket(ticket);
  if (!prWorkId || !ticket.pr.head_sha) return "PR incomplète";
  const linkedMyPr = findLinkedMyPrForTicket(vm?.state, ticket);
  return launchBlockReason(vm, {
    repo: ticket.repo,
    sourceKind: "forge",
    blockedBy: [],
    activeRun: findActiveRun(vm, [prWorkId, ticket.work_id], linkedMyPr?.run_id ?? ticket.run_id),
  });
}

export function myPrFixLaunchBlockReason(vm, pr) {
  if (!pr) return "PR à corriger introuvable";
  if (!pr.work_id || !pr.head_sha) return "PR incomplète";
  const linkedTicket = findLinkedTicketForPr(vm?.state, pr.work_id);
  return launchBlockReason(vm, {
    repo: pr.repo,
    sourceKind: "forge",
    blockedBy: [],
    activeRun: findActiveRun(vm, [pr.work_id, linkedTicket?.work_id], pr.run_id ?? linkedTicket?.run_id ?? null),
  });
}

export function reviewLaunchBlockReason(vm, review) {
  if (!review) return "PR introuvable";
  return launchBlockReason(vm, {
    repo: review.repo,
    sourceKind: "forge",
    blockedBy: [],
    activeRun: findActiveRun(vm, [review.work_id], review.run_id),
  });
}

export function resolveQueueLaunch(vm, entry) {
  if (!vm || !entry) return { kind: null, target: null, blockReason: "Cible introuvable" };
  if (entry.kind === "ticket") {
    const ticket = (vm.state.tickets ?? []).find((item) => item.work_id === entry.work_id) ?? null;
    if (!ticket) return { kind: "ticket", target: null, blockReason: "Ticket introuvable" };
    return { kind: "ticket", target: ticket, blockReason: ticketLaunchBlockReason(vm, ticket) };
  }
  if (entry.kind === "review") {
    const review = (vm.state.reviews ?? []).find((item) => item.work_id === entry.work_id) ?? null;
    if (!review) return { kind: "review", target: null, blockReason: "PR introuvable" };
    return { kind: "review", target: review, blockReason: reviewLaunchBlockReason(vm, review) };
  }
  if (entry.kind === "fix") {
    const myPr = (vm.state.my_pull_requests ?? []).find((item) => item.work_id === entry.work_id) ?? null;
    if (myPr) return { kind: "fix", targetKind: "pr", target: myPr, blockReason: myPrFixLaunchBlockReason(vm, myPr) };
    const ticket =
      (vm.state.tickets ?? []).find(
        (item) => item.work_id === entry.work_id || (item.pr && prWorkIdForTicket(item) === entry.work_id),
      ) ?? null;
    if (!ticket?.pr) return { kind: "fix", target: null, blockReason: "PR à corriger introuvable" };
    return { kind: "fix", targetKind: "ticket", target: ticket, blockReason: fixLaunchBlockReason(vm, ticket) };
  }
  return { kind: null, target: null, blockReason: "Type de cible inconnu" };
}

export function queueFixHasCodexFindings(state, entry) {
  if (!state || !entry || entry.kind !== "fix") return false;
  return (state.my_pull_requests ?? []).some(
    (item) => item?.work_id === entry.work_id && item.codex_review === "findings",
  );
}

function isCodexOnlyFix(state, entry) {
  if (!state || !entry || entry.kind !== "fix") return false;
  const myPr = (state.my_pull_requests ?? []).find((item) => item?.work_id === entry.work_id);
  return Boolean(myPr && myPr.mergeable !== "conflicting" && myPr.codex_review === "findings");
}

export function queueEntryKindLabel(state, entry) {
  if (!entry) return "Élément";
  if (entry.kind === "ticket") return "Ticket";
  if (entry.kind === "review") return "Revue";
  if (entry.kind === "fix") {
    return isCodexOnlyFix(state, entry) ? "Correction Codex" : "Correction de conflit";
  }
  return "Élément";
}

export function isQueueEntryAutoAllowed(state, entry) {
  if (!state || !entry) return false;
  const repoCap = state.capacity?.repos?.[entry.repo];
  if (!repoCap) return false;
  if (entry.kind === "ticket") {
    return Boolean(repoCap.auto_tickets);
  }
  if (entry.kind === "review") {
    return Boolean(repoCap.auto_review) && !repoCap.public && repoCap.trusted !== false;
  }
  if (entry.kind === "fix") {
    const autoRebase = Boolean(repoCap.auto_rebase) && repoCap.trusted !== false;
    const autoCodexFix =
      Boolean(repoCap.auto_merge) &&
      repoCap.forge === "github" &&
      queueFixHasCodexFindings(state, entry);
    return autoRebase || autoCodexFix;
  }
  return false;
}

function queueManualReason(state, entry) {
  const repoCap = state?.capacity?.repos?.[entry?.repo];
  if (!entry || !repoCap) return null;
  if (entry.kind === "review") {
    if (repoCap?.public || repoCap?.trusted === false) return "auto-review verrouillé";
    return "auto-review OFF";
  }
  if (entry.kind === "ticket") return "auto-tickets OFF";
  if (entry.kind === "fix") {
    if (isCodexOnlyFix(state, entry)) {
      return repoCap?.forge === "bitbucket" ? "auto-merge indisponible" : "auto-merge OFF";
    }
    if (repoCap?.trusted === false) return "auto-rebase verrouillé";
    return "auto-rebase OFF";
  }
  return null;
}

export function describeQueueEntry(vm, entry, resolved, busyConfig = null) {
  const state = vm?.state ?? null;
  const kindLabel = queueEntryKindLabel(state, entry);
  const manualBlock = resolved?.blockReason ?? null;
  const autoAllowed = isQueueEntryAutoAllowed(state, entry);
  let modeLabel;
  let autoReady = false;
  let blocked = false;
  let tooltip;

  if (manualBlock) {
    modeLabel = `Lancer désactivé : ${manualBlock}`;
    blocked = true;
    tooltip = `${kindLabel} · ${modeLabel}`;
  } else if (!autoAllowed) {
    modeLabel = "Manuel";
    const reason = queueManualReason(state, entry);
    tooltip = reason ? `${kindLabel} · Manuel (${reason})` : `${kindLabel} · Manuel`;
  } else if (state?.paused) {
    modeLabel = "Auto en pause";
    tooltip = `${kindLabel} · ${modeLabel}`;
  } else if (!entry?.launchable) {
    modeLabel =
      entry?.wait_reason === "Pause active" && busyConfig === "cfg:paused"
        ? "Confirmation en cours…"
        : (entry?.wait_reason ?? "En attente");
    tooltip = `${kindLabel} · ${modeLabel}`;
  } else {
    modeLabel = "Prêt (auto)";
    autoReady = true;
    tooltip = `${kindLabel} · ${modeLabel}`;
  }

  return {
    kindLabel,
    modeLabel,
    autoReady,
    blocked,
    subtitle: `${shortRepo(entry?.repo)} · ${kindLabel} · ${modeLabel}`,
    tooltip,
  };
}

export function drawerLaunchBlockReason(vm, drawer) {
  if (!drawer) return null;
  if (!vm) return "État indisponible";
  if (drawer.kind === "ticket") {
    const ticket = (vm.state.tickets ?? []).find((item) => item.work_id === drawer.workId) ?? null;
    return ticketLaunchBlockReason(vm, ticket);
  }
  if (drawer.kind === "review") {
    const review = (vm.state.reviews ?? []).find((item) => item.work_id === drawer.workId) ?? null;
    return reviewLaunchBlockReason(vm, review);
  }
  if (drawer.kind === "fix") {
    const myPr = (vm.state.my_pull_requests ?? []).find((item) => item.work_id === drawer.workId) ?? null;
    if (myPr) return myPrFixLaunchBlockReason(vm, myPr);
    const ticket =
      (vm.state.tickets ?? []).find(
        (item) => item.pr && (prWorkIdForTicket(item) === drawer.workId || item.work_id === drawer.sourceWorkId),
      ) ?? null;
    return fixLaunchBlockReason(vm, ticket);
  }
  return "Type de cible inconnu";
}

export function defaultProductConfirmNote(item, action, optionKey) {
  if (action !== "decide") return "";
  const proposal = item?.proposal;
  const suggested = typeof proposal?.suggested_answer === "string" ? proposal.suggested_answer : "";
  const proposalMatchesOption =
    suggested.trim().length > 0 &&
    (proposal.option_key ? optionKey === proposal.option_key : !optionKey);
  if (proposalMatchesOption) return suggested;
  return optionKey ? `Option ${optionKey} retenue.` : "";
}

export function buildPromptPreview(templateText, kind, target) {
  const base =
    templateText ??
    (kind === "review"
      ? "Relisez la pull request #{{pr.number}} du dépôt {{repo}} au commit `{{pr.head_sha}}`.\nTitre : {{pr.title}} ({{pr.url}})."
      : kind === "fix"
        ? "Corrigez la pull request #{{pr.number}} du dépôt {{repo}} sur la branche {{branch}} (`{{pr.head_sha}}`).\nChecks : {{ci.failing_checks}}."
        : "Implémentez {{ticket.key}} dans {{repo}} sur la branche {{branch}}.\nTitre : {{ticket.title}} ({{ticket.url}}).");
  const vars = {
    repo: target.repo ?? "",
    branch: target.branch ?? "auto",
    "ticket.key": target.key ?? "",
    "ticket.title": target.title ?? "",
    "ticket.url": target.url ?? "",
    "pr.number": target.number != null ? String(target.number) : "",
    "pr.title": target.title ?? "",
    "pr.url": target.url ?? "",
    "pr.head_sha": target.head_sha ?? "",
    "ci.failing_checks": target.failing_checks ?? "voir la forge",
    result_path: "~/.local/state/herdr-cockpit/runs/<run_id>.json",
    verdict_path: "~/.local/state/herdr-cockpit/verdicts/<run_id>.json",
  };
  return base.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : match,
  );
}

export const DEFAULT_FULL_AUTO_BLOCKERS = [
  "P0-1 : hc send --if-question <fp> absent de hc",
  "P0-2 : profil arbitre isolé sans accès hc/git/inbox non prouvé",
];

export function hasDatedSource(option) {
  return Boolean(option?.recommended && typeof option.source_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(option.source_date));
}

export function validProposalFor(item) {
  const proposal = item?.proposal;
  if (!proposal || typeof proposal !== "object") return null;
  if (proposal.fingerprint && proposal.fingerprint !== item.fingerprint) return null;
  if (item.repo && proposal.repo && proposal.repo !== item.repo) return null;
  return proposal;
}

export function isArbitrableItem(item, repo = null) {
  if (!item || item.delivery === "applied") return false;
  if (repo !== null && item.repo !== repo) return false;
  return item.origin === "product" || item.category === "decision";
}

export function closeActionBlockReason(vm, busyAction) {
  if (vm?.hcDown) return "Herdr Core indisponible";
  if (busyAction) return "Action en cours";
  return null;
}

export function arbitrateBlockReason(vm, repo) {
  if (!vm) return "État indisponible";
  if (vm.stale) return "État obsolète (> 15 min)";
  if (vm.hcDown) return "Herdr Core indisponible";
  if (!repo) return "Sélectionnez un dépôt";
  const activeRepos = vm.state.arbitrator?.active_repos ?? [];
  if (activeRepos.includes(repo)) return `Arbitre déjà actif sur ${shortRepo(repo)}`;
  const cap = vm.state.capacity;
  if ((cap?.active ?? 0) >= (cap?.max_active ?? 0)) {
    return `Cap ce Mac atteint (${cap?.active ?? 0}/${cap?.max_active ?? 0})`;
  }
  const hasArbitrable = vm.interventions.some((item) => isArbitrableItem(item, repo));
  if (!hasArbitrable) {
    const hasNonArbitrableOpen = vm.interventions.some(
      (item) => item.repo === repo && item.delivery !== "applied" && CATEGORY_META[item.category]?.actionable,
    );
    if (hasNonArbitrableOpen) {
      return `Seules des interventions non arbitrables par la CLI sont ouvertes pour ${shortRepo(repo)} (utiliser Répondre, Reprendre ou Clore)`;
    }
    return `Aucune demande arbitrable ouverte pour ${shortRepo(repo)}`;
  }
  return null;
}

export function buildViewModel(state, liveTerminals, nowMs, localDeliveries = {}) {
  if (!state) return null;
  const liveMap = new Map();
  for (const term of liveTerminals ?? []) {
    if (term && term.state !== "finished" && typeof term.address === "string") {
      liveMap.set(term.address, term);
    }
  }
  const liveIds = new Set(liveMap.keys());
  const hcSource = state.sources?.hc ?? { ok: false, observed_at: null, error: "hc inconnu" };
  const hcDown = hcSource.ok === false;
  const inboxSource = state.sources?.inbox ?? { ok: false, observed_at: null, error: null };
  const generatedMs = Date.parse(state.generated_at ?? "");
  const ageMs = Number.isFinite(generatedMs) ? Math.max(0, nowMs - generatedMs) : Number.POSITIVE_INFINITY;
  const stale = !Number.isFinite(generatedMs) || ageMs > STALE_MS;

  const runs = runById(state);
  const workIndex = buildWorkIndex(state);
  const pinnedIds = new Set((state.queue ?? []).filter((entry) => entry.pinned).map((entry) => entry.work_id));
  const interventions = (state.interventions ?? []).map((item) => {
    const term = item.terminal_id ? liveMap.get(item.terminal_id) : null;
    const termStatus = normalizeTerminalStatus(term?.status);
    const localDel = localDeliveries[item.fingerprint];
    const delivery = mergeDeliveryState(item.delivery, localDel);
    const blockedTerminal =
      termStatus === "blocked" || termStatus === "auth" || termStatus === "trust" || termStatus === "error";
    const proposal = validProposalFor(item);
    return {
      ...item,
      delivery,
      proposal,
      terminalMissing: Boolean(item.terminal_id && !hcDown && !liveIds.has(item.terminal_id)),
      blockedTerminal,
      canInlineReply: Boolean(
        item.origin === "agent" &&
          item.terminal_id &&
          !hcDown &&
          liveIds.has(item.terminal_id) &&
          !blockedTerminal &&
          delivery !== "applied" &&
          delivery !== "sent",
      ),
      canDecideProduct: Boolean(
        item.origin === "product" &&
          item.product &&
          typeof item.product.id === "string" &&
          typeof item.product.revision === "string" &&
          delivery !== "applied",
      ),
    };
  });
  const openActionableInterventionTerminals = new Set(
    interventions
      .filter(
        (item) =>
          item.terminal_id &&
          item.delivery !== "applied" &&
          Boolean(CATEGORY_META[item.category]?.actionable),
      )
      .map((item) => item.terminal_id),
  );
  const lostRuns = (state.runs ?? [])
    .filter(
      (r) =>
        isLostRun(r, liveIds, !hcDown) &&
        !(r.terminal_id && openActionableInterventionTerminals.has(r.terminal_id)),
    )
    .map((r) => {
      const work = workIndex.get(r.work_id);
      return {
        ...r,
        workKey: work?.key ?? shortKeyFromWorkId(r.work_id),
        workTitle: work?.title ?? null,
      };
    });

  const actionableInterventions = interventions.filter(
    (item) => CATEGORY_META[item.category]?.actionable && item.delivery !== "applied",
  ).length;
  const actionableTickets = (state.tickets ?? []).filter(
    (ticket) =>
      ticket.state === "ready" &&
      !isSourceDown(state, ticket.repo, "tracker") &&
      !isRunActive(ticket.run_id ? runs.get(ticket.run_id) : null, liveIds, !hcDown),
  ).length;
  const actionableReviews = (state.reviews ?? []).filter(
    (review) =>
      isReviewActionable(review) &&
      !isSourceDown(state, review.repo, "forge") &&
      !findActiveRunIn(state, runs, liveIds, !hcDown, [review.work_id], review.run_id),
  ).length;
  const actionableFixes = (state.my_pull_requests ?? []).filter((pr) => {
    if (!isPrFixable(pr) || isSourceDown(state, pr.repo, "forge")) return false;
    const linkedTicket = findLinkedTicketForPr(state, pr.work_id);
    return !findActiveRunIn(
      state,
      runs,
      liveIds,
      !hcDown,
      [pr.work_id, linkedTicket?.work_id],
      pr.run_id ?? linkedTicket?.run_id ?? null,
    );
  }).length;
  const actionableQueue = (state.queue ?? []).filter((entry) => entry.launchable).length;

  const failedSources = [];
  if (hcDown) failedSources.push({ id: "hc", kind: "hc", iconKey: "hc", label: "Herdr Core (hc)", ...hcSource });
  if (inboxSource.ok === false && inboxSource.error) {
    failedSources.push({ id: "inbox", kind: "inbox", iconKey: "inbox", label: "inbox.md", ...inboxSource });
  }
  for (const [repo, entry] of Object.entries(state.sources?.repos ?? {})) {
    const repoForge =
      (state.reviews ?? []).find((r) => r.repo === repo)?.forge ??
      (state.my_pull_requests ?? []).find((pr) => pr.repo === repo)?.forge;
    const repoTracker = (state.tickets ?? []).find((tk) => tk.repo === repo)?.tracker;
    if (entry?.forge?.ok === false) {
      const iconKey = repoForge ?? (String(entry.forge.error ?? "").includes("bkt") ? "bitbucket" : "github");
      failedSources.push({ id: `forge:${repo}`, kind: "forge", iconKey, repo, label: `Forge · ${shortRepo(repo)}`, ...entry.forge });
    }
    if (entry?.tracker?.ok === false) {
      const iconKey = repoTracker ?? (String(entry.tracker.error ?? "").includes("linear") ? "linear" : "github");
      failedSources.push({ id: `tracker:${repo}`, kind: "tracker", iconKey, repo, label: `Tracker · ${shortRepo(repo)}`, ...entry.tracker });
    }
  }

  const arbitrator = {
    full_auto_available: Boolean(state.arbitrator?.full_auto_available),
    full_auto_blockers:
      Array.isArray(state.arbitrator?.full_auto_blockers) && state.arbitrator.full_auto_blockers.length > 0
        ? state.arbitrator.full_auto_blockers
        : DEFAULT_FULL_AUTO_BLOCKERS,
    active_repos: Array.isArray(state.arbitrator?.active_repos) ? state.arbitrator.active_repos : [],
  };
  const arbitratableRepos = [
    ...new Set([
      ...Object.keys(state.capacity?.repos ?? {}),
      ...interventions.map((item) => item.repo).filter(Boolean),
    ]),
  ];

  return {
    state,
    stale,
    ageLabel: formatAge(state.generated_at, nowMs),
    hcSource,
    hcDown,
    inboxSource,
    failedSources,
    runs,
    pinnedIds,
    lostRuns,
    liveIds,
    interventions,
    arbitrator,
    arbitratableRepos,
    counts: {
      arbitrer: actionableInterventions + lostRuns.length,
      file: actionableQueue,
      tickets: actionableTickets,
      prs: actionableFixes + actionableReviews,
    },
  };
}

export function pickNextFocusTarget(vm) {
  if (!vm) return null;
  if (!vm.hcDown) {
    for (const category of CATEGORY_ORDER) {
      if (!CATEGORY_META[category].actionable) continue;
      const match = vm.interventions.find(
        (item) => item.category === category && item.delivery !== "applied" && item.terminal_id && vm.liveIds.has(item.terminal_id),
      );
      if (match) return { kind: "terminal", terminal: match.terminal_id, tab: "arbitrer" };
    }
    const activeRun = (vm.state.runs ?? []).find(
      (r) => r.terminal_id && vm.liveIds.has(r.terminal_id) && (r.state === "active" || r.state === "launching"),
    );
    if (activeRun) return { kind: "terminal", terminal: activeRun.terminal_id, tab: "file" };
  }
  if (vm.counts.arbitrer > 0) return { kind: "tab", tab: "arbitrer" };
  if (vm.counts.prs > 0) return { kind: "tab", tab: "prs" };
  if (vm.counts.tickets > 0) return { kind: "tab", tab: "tickets" };
  return { kind: "tab", tab: "file" };
}
