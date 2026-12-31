export const STALE_MS = 15 * 60 * 1000;

export const TABS = [
  { id: "arbitrer", label: "Arbitrer" },
  { id: "file", label: "File" },
  { id: "tickets", label: "Tickets" },
  { id: "prs", label: "PRs" },
];

export const CATEGORY_ORDER = ["decision", "human_action", "validation", "external_wait"];

export const CATEGORY_META = {
  decision: { id: "decision", label: "Décisions prêtes", actionable: true },
  human_action: { id: "human_action", label: "Actions humaines", actionable: true },
  validation: { id: "validation", label: "Validations", actionable: true },
  external_wait: { id: "external_wait", label: "Attentes externes", actionable: false },
};

export const SOURCE_ICONS = {
  github: "mods/cockpit/icons/github.svg",
  linear: "mods/cockpit/icons/linear.svg",
  bitbucket: "mods/cockpit/icons/bitbucket.svg",
  hc: "mods/cockpit/icons/hc.svg",
  inbox: "mods/cockpit/icons/inbox.svg",
  refresh: "mods/cockpit/icons/refresh.svg",
};

export function shortRepo(repo) {
  const value = String(repo ?? "");
  const slash = value.lastIndexOf("/");
  return slash >= 0 ? value.slice(slash + 1) : value;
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

export function oneLine(value, maxLen = 140) {
  const clean = String(value ?? "").replace(/\s+/g, " ").trim();
  return clean.length <= maxLen ? clean : `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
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
  const repoSources = state?.sources?.repos?.[repo];
  if (!repoSources) return false;
  const entry = repoSources[kind];
  return Boolean(entry && entry.ok === false);
}

export function isReviewActionable(review) {
  if (!review || review.is_draft) return false;
  if (!review.verdict) return true;
  return review.verdict.sha !== review.head_sha;
}

export function buildViewModel(state, liveTerminals, nowMs) {
  if (!state) return null;
  const liveIds = new Set(
    (liveTerminals ?? [])
      .filter((t) => t && t.state !== "finished" && typeof t.address === "string")
      .map((t) => t.address),
  );
  const hcSource = state.sources?.hc ?? { ok: false, observed_at: null, error: "hc inconnu" };
  const hcDown = hcSource.ok === false;
  const inboxSource = state.sources?.inbox ?? { ok: false, observed_at: null, error: null };
  const generatedMs = Date.parse(state.generated_at ?? "");
  const ageMs = Number.isFinite(generatedMs) ? Math.max(0, nowMs - generatedMs) : Number.POSITIVE_INFINITY;
  const stale = !Number.isFinite(generatedMs) || ageMs > STALE_MS;

  const runs = runById(state);
  const lostRuns = (state.runs ?? []).filter((r) => isLostRun(r, liveIds, !hcDown));
  const interventions = (state.interventions ?? []).map((item) => ({
    ...item,
    terminalMissing: Boolean(item.terminal_id && !hcDown && !liveIds.has(item.terminal_id)),
  }));

  const actionableInterventions = interventions.filter(
    (item) => CATEGORY_META[item.category]?.actionable && item.delivery !== "applied",
  ).length;
  const actionableTickets = (state.tickets ?? []).filter(
    (ticket) => ticket.state === "ready" && !isSourceDown(state, ticket.repo, "tracker"),
  ).length;
  const actionableReviews = (state.reviews ?? []).filter(
    (review) => isReviewActionable(review) && !isSourceDown(state, review.repo, "forge"),
  ).length;
  const actionableQueue = (state.queue ?? []).filter((entry) => entry.launchable).length;

  const failedSources = [];
  if (hcDown) failedSources.push({ id: "hc", kind: "hc", iconKey: "hc", label: "Herdr Core (hc)", ...hcSource });
  for (const [repo, entry] of Object.entries(state.sources?.repos ?? {})) {
    const repoForge = (state.reviews ?? []).find((r) => r.repo === repo)?.forge;
    const repoTracker = (state.tickets ?? []).find((tk) => tk.repo === repo)?.tracker;
    if (entry?.forge?.ok === false) {
      const iconKey = repoForge ?? (String(entry.forge.error ?? "").includes("bkt") ? "bitbucket" : "github");
      failedSources.push({
        id: `forge:${repo}`,
        kind: "forge",
        iconKey,
        repo,
        label: `Forge · ${shortRepo(repo)}`,
        ...entry.forge,
      });
    }
    if (entry?.tracker?.ok === false) {
      const iconKey = repoTracker ?? (String(entry.tracker.error ?? "").includes("linear") ? "linear" : "github");
      failedSources.push({
        id: `tracker:${repo}`,
        kind: "tracker",
        iconKey,
        repo,
        label: `Tracker · ${shortRepo(repo)}`,
        ...entry.tracker,
      });
    }
  }

  return {
    state,
    stale,
    ageLabel: formatAge(state.generated_at, nowMs),
    hcSource,
    hcDown,
    inboxSource,
    failedSources,
    runs,
    lostRuns,
    liveIds,
    interventions,
    counts: {
      arbitrer: actionableInterventions + lostRuns.length,
      file: actionableQueue,
      tickets: actionableTickets,
      prs: actionableReviews,
    },
  };
}

export function pickNextFocusTarget(vm) {
  if (!vm) return null;
  for (const category of CATEGORY_ORDER) {
    if (!CATEGORY_META[category].actionable) continue;
    const match = vm.interventions.find(
      (item) =>
        item.category === category &&
        item.delivery !== "applied" &&
        item.terminal_id &&
        vm.liveIds.has(item.terminal_id),
    );
    if (match) return { kind: "terminal", terminal: match.terminal_id, tab: "arbitrer" };
  }
  const activeRun = (vm.state.runs ?? []).find(
    (r) => r.terminal_id && vm.liveIds.has(r.terminal_id) && (r.state === "active" || r.state === "launching"),
  );
  if (activeRun) return { kind: "terminal", terminal: activeRun.terminal_id, tab: "file" };
  if (vm.counts.arbitrer > 0) return { kind: "tab", tab: "arbitrer" };
  if (vm.counts.prs > 0) return { kind: "tab", tab: "prs" };
  if (vm.counts.tickets > 0) return { kind: "tab", tab: "tickets" };
  return { kind: "tab", tab: "file" };
}
