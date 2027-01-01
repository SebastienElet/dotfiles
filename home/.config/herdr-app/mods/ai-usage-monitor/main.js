import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, HoverCard, InputState } from "gpui-base";
import {
  exec,
  home,
  appHome,
  readTextFile,
  writeTextFile,
  pickFolder,
  spaces,
  machines,
  panes,
  agents,
  focused,
  layout,
  layouts,
  notify,
  playSound,
  setWindowTitle,
  theme,
  props,
  run,
  closeOverlay,
  shared,
  setShared,
  nextCommand,
  checking,
  window,
  watchFolder,
  knownAgents,
  hc,
  keys,
} from "herdr";
import { PROVIDERS, getProvider } from "./providers/index.js";
import { fetchMachineHealth } from "./providers/machineHealth.js";
import { clearLogProgress, fetchLocalTokens } from "./providers/localTokens.js";
import {
  LOCAL_BASELINE_OPTIONS,
  fetchLocalLlmUsage,
  summarizeLocalLlmSavings,
} from "./providers/localLlmSavings.js";
import { fetchProviderIncidents } from "./providers/statusPage.js";
import { detectProviders, planDetection } from "./providers/detect.js";
import { fetchAgentSpend, spendKind } from "./providers/agentSpend.js";
import { fetchPriceList, PRICE_REFRESH_MS, PRICE_RETRY_MS } from "./providers/priceList.js";
import {
  buildJsonReport,
  buildCsvReport,
  buildWeeklyWrapped,
  exportReportFile,
  copyReportText,
  makeNamer,
} from "./providers/exportReport.js";
import { sendWebhookAlert } from "./providers/webhook.js";
import {
  ACCOUNTS_FILENAME,
  accountCacheKey,
  loadAccountsConfig,
  saveAccountsConfig,
  resolveProviderEntries,
  buildLaunchArgv,
  profileCredentialError,
  privateSnapshot,
  describeProviderError,
  machineStorageKey,
} from "./providers/accounts.js";
import {
  clampFraction,
  formatDuration,
  manualRetryAllowed,
  nextBackoff,
  formatRelativeAge,
  formatResetClock,
  findSwitchSuggestion,
  formatTokensCompact,
  formatContextFill,
  formatCacheWarmth,
  evaluateSpendAlerts,
  windowTitleText,
  groupDepletionForecast,
  healthColor,
  isMajorIncident,
  quotaAlertTag,
  parseLimitNotice,
  switchDismissToken,
  reorderIds,
  setShowEmails,
  pruneHistoryMap,
  machineName,
  setKnownMachines,
  stripIdentity,
  stripHealthIdentity,
} from "./format.js";
import {
  USAGE_LAYOUT,
  PANEL_BLOCK_ID,
  PREV_LAYOUT_STORAGE_KEY,
  foreignShortcut,
  layoutHasAnchors,
  pruneShortcutsFile,
  removeUsageLayout,
  usageBlocksIn,
  usageLayoutPath,
  writeUsageLayout,
} from "./layoutSetup.js";
import { compactBucketLine, selectWindowMetric } from "./ui/components.js";
import { renderBarView } from "./ui/bar.js";
import { renderSidebarView } from "./ui/sidebar.js";
import { renderOverviewView } from "./ui/overview.js";
import { renderProviderView } from "./ui/providerView.js";
import {
  ALERT_THRESHOLDS,
  BAR_DENSITIES,
  WINDOW_TITLE_MODES,
  BAR_WINDOWS,
  MONTHLY_BUDGET_PRESETS,
  DAILY_SPEND_ALERT_PRESETS,
  SESSION_SPEND_ALERT_PRESETS,
  renderProviderPicker,
  renderSettingsView,
} from "./ui/settings.js";

const SHARED_SCREEN_REVISION = "ai-usage-monitor.screen-revision.v1";
const SHARED_CACHE_REVISION = "ai-usage-monitor.cache-revision.v1";
const SHARED_LOG_REVISION = "ai-usage-monitor.log-revision.v1";
const SHARED_SNAPSHOTS_KEY = "ai-usage-monitor.snapshots.v4";
const LAYOUT_HINT_DISMISSED_KEY = "ai-usage-monitor:layout:hint-dismissed";
const SHARED_PREFS_KEY = "ai-usage-monitor.prefs.v4";
const SHARED_ERRORS_KEY = "ai-usage-monitor.errors.v5";
const SHARED_HISTORY_KEY = "ai-usage-monitor.history.v2";
const LOCAL_HISTORY_KEY = "ai-usage-monitor.history.24h.v1";
const SHARED_HEALTH_KEY = "ai-usage-monitor.health.v1";
const SHARED_TOKENS_KEY = "ai-usage-monitor.tokens.v1";
const SHARED_LOCAL_LLM_KEY = "ai-usage-monitor.local-llm.v1";
const SHARED_ALERTS_KEY = "ai-usage-monitor.alerts.v2";
const LEGACY_ACCOUNTS_KEY = "ai-usage-monitor.accounts.v1";
const ACCOUNTS_SAVE_KEY = "ai-usage-monitor.accounts-save.v1";

/** Opaque, content-derived revision for an accounts file edited outside the app. */
function externalAccountsRevision(config) {
  const text = JSON.stringify([config?.allAccounts || [], config?.customPrices || {}, config?.webhook || null]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `ext:${text.length.toString(36)}:${h.toString(36)}`;
}
const SHARED_BACKOFF_KEY = "ai-usage-monitor.backoff.v1";
// One in-flight request per provider/profile key across every copy (bar, panel, window):
// { [key]: { owner, gen, untilMs } }; and the generation of the newest committed result.
const SHARED_INFLIGHT_PREFIX = "ai-usage-monitor.inflight.v2:";
const INFLIGHT_LEASE_MS = 45000;
// How often a live lease renews itself; the lease is short enough that a copy
// that died mid-fetch can't suppress refreshes for long.
const INFLIGHT_RENEW_MS = 15000;
// How long a live lease renews itself; after this the lease expires even if
// the fetch is still running.
const INFLIGHT_MAX_AGE_MS = 5 * 60_000;
// Settle time before a claimed lease is trusted (plus up to the same again, randomized).
const INFLIGHT_SETTLE_MS = 60;
// The one copy that watches this computer's agent log folders: { owner, untilMs }.
const SHARED_LOG_WATCH_KEY = "ai-usage-monitor.log-watch.v1";
const LOG_WATCH_LEASE_MS = 60000;
// An accounts file that stays empty this long was emptied on purpose.
const ACCOUNTS_EMPTY_GRACE_MS = 90000;
const sameProfile = (a, b) =>
  Boolean(a && b) && a.provider === b.provider && a.machine === b.machine && a.id === b.id;
const COPY_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const SHARED_INCIDENTS_KEY = "ai-usage-monitor.incidents.v1";
// models.dev list prices: { fetchedAt, checkedAt, etag, count, prices, error }
const SHARED_PRICES_KEY = "ai-usage-monitor.prices.v1";
// What a stored reading keeps of its account while identities are hidden (see stripIdentity).

const CLOCK_TICK_MS = 60 * 1000;
const REFRESH_INTERVALS_MIN = [1, 5, 15, 0];
const SHARED_COMMAND_CLAIM_KEY = "ai-usage-monitor.command-claim.v1";
const SHARED_DETECT_KEY = "ai-usage-monitor.detect.v3";
const SHARED_AGENT_SPEND_KEY = "ai-usage-monitor.agent-spend.v1";
const SHARED_LIMITS_KEY = "ai-usage-monitor.agent-limits.v2";
const SHARED_SWITCH_DISMISS_KEY = "ai-usage-monitor.switch-dismissed.v1";
const DETECT_HANDLED_KEY = "ai-usage-monitor:detect:handled";
const LOGS_CONSENT_DISMISSED_KEY = "ai-usage-monitor:local-logs:asked";
// Token & cost stats read agent conversation logs: off until the person turns it on.
export const LOCAL_LOG_MODES = ["off", "local"];
const COMMAND_CLAIM_WINDOW_MS = 2000;
// Live token stats: rescan local logs this long after the last write burst.
const LOG_WATCH_SETTLE_MS = 10000;
/** How often agent tabs are checked for a usage-limit message, and resumed. */
const AGENT_SCAN_MS = 5000;
const AGENT_SPEND_MS = 60000;
/** Typed into a rate-limited agent once its limit resets (when resuming is on). */
const RESUME_TEXT = "continue";
/** After the reset time: a minute's grace before resuming, then at most this many tries. */
const RESUME_GRACE_MS = 60000;
const RESUME_MAX_TRIES = 2;
/** Which preference turns each kind of alert on or off. */
const ALERT_EVENT_PREFS = {
  low: "alertLowQuota",
  reset: "alertReset",
  incident: "alertIncidents",
  limit: "inspectAgentScreens",
  resumed: "inspectAgentScreens",
  spend: "alertSpend",
};
// A watch that can't start (folder missing, too many folders) is retried this often.
const LOG_WATCH_RETRY_MS = 10 * 60 * 1000;
// A watch that resolves with no changes is re-armed after this pause.
const LOG_WATCH_IDLE_RETRY_MS = 30 * 1000;
// Agent log folders under home; the timer still covers remote machines.
const WATCHED_LOG_DIRS = [".claude/projects", ".codex/sessions", ".gemini/antigravity-cli/brain", ".omp/agent/sessions"];
const BACKOFF_STEPS_MIN = [5, 10, 20, 30];
const VALID_BAR_WINDOWS = new Set(BAR_WINDOWS.map((w) => w.id));
const VALID_LOCAL_BASELINES = new Set(LOCAL_BASELINE_OPTIONS.map((o) => o.id));
const DEFAULT_ENABLED_PROVIDERS = PROVIDERS.filter((p) => !p.optional).map((p) => p.id);

function findLayoutNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = findLayoutNode(child, id);
    if (found) return found;
  }
  return null;
}

function matchProviderFromText(text) {
  if (!text) return null;
  const s = String(text).toLowerCase();
  if (/\b(claude|claude-code)\b/.test(s)) return "claude";
  if (/\bcodex\b/.test(s)) return "codex";
  if (/\bgrok\b/.test(s)) return "grok";
  if (/\b(agy|antigravity)\b/.test(s)) return "antigravity";
  if (/\bcopilot\b/.test(s)) return "copilot";
  if (/\bcursor\b/.test(s)) return "cursor";
  if (/\bopencode\b/.test(s)) return "opencode";
  if (/\bollama\b/.test(s)) return "ollama";
  if (/\b(lms|lmstudio|lm-studio)\b/.test(s)) return "lmstudio";
  return null;
}

function readSharedObject(key, fallback = {}) {
  try {
    const val = shared(key);
    return val && typeof val === "object" && !Array.isArray(val) ? val : fallback;
  } catch {
    return fallback;
  }
}

function readLocalHistory() {
  try {
    const raw = localStorage.getItem(LOCAL_HISTORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalHistory(map) {
  try {
    localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(map));
  } catch {
    // Storage unavailable (e.g. during check mode).
  }
}

function summarizeMulti(snaps, barWindow = "min") {
  let minFrac = 1;
  let maxFrac = 0;
  let soonestReset = null;
  const metrics = snaps.map((s) => selectWindowMetric(s, barWindow));
  for (const m of metrics) {
    const f = clampFraction(m.frac);
    if (f < minFrac) minFrac = f;
    if (f > maxFrac) maxFrac = f;
    if (m.resetMs && (soonestReset === null || m.resetMs < soonestReset)) {
      soonestReset = m.resetMs;
    }
  }
  const minPct = Math.round(minFrac * 100);
  const maxPct = Math.round(maxFrac * 100);
  let text;
  if (metrics.length <= 1) {
    text = metrics[0] ? metrics[0].summary : "—";
  } else if (maxPct - minPct >= 10) {
    text = `${minPct}–${maxPct}%`;
  } else {
    text = `${maxPct}%×${metrics.length}`;
  }
  return { minFrac, maxFrac, soonestReset, text };
}

function buildCheckFixtures(now) {
  const hr = 3600 * 1000;
  const claudeWorkKey = accountCacheKey(null, "claude", "work");
  const claudeDefKey = accountCacheKey(null, "claude", "default");
  return {
    accounts: [
      {
        id: "work",
        provider: "claude",
        machine: null,
        label: "Work",
        configDir: "~/.claude-work",
        env: null,
        enabled: true,
      },
    ],
    incidents: {
      claude: {
        indicator: "minor",
        description: "Elevated API latency (sample check fixture)",
        fetchedAt: now,
      },
    },
    backoffs: {
      [claudeWorkKey]: {
        untilMs: now + 8 * 60 * 1000,
        attempts: 1,
        retryAfterSec: 480,
      },
    },
    runningAgents: { claude: 2 },
    agents: [
      { address: "t1", status: "working", seq: 4, tab: "tb1", where: "api / 1", machine: null, providerId: "claude", programName: "Claude Code", kind: "claude" },
      { address: "t2", status: "done", seq: 7, tab: "tb2", where: "api / 2", machine: null, providerId: "codex", programName: "Codex", kind: "codex" },
    ],
    agentSpend: {
      t1: {
        tokens: 18400000,
        costUsd: 23.41,
        model: "claude-opus-5-5",
        turns: 96,
        lastAt: now - 45 * 1000,
        contextTokens: 156000,
        contextWindow: 200000,
        cacheTtlMs: 300000,
        cacheAt: now - 85 * 1000,
        rssMb: 485,
      },
      t2: {
        tokens: 403699,
        costUsd: 0.43,
        model: "gpt-6.2-sol",
        turns: 9,
        lastAt: now - 25 * 60 * 1000,
        contextTokens: 64000,
        contextWindow: 272000,
        rssMb: 390,
      },
    },
    limits: {
      t2: {
        providerId: "codex",
        name: "Codex",
        where: "api / 2",
        resetAt: now + 2 * hr,
        line: "You've hit your usage limit. Try again at 3:05 PM.",
        armed: true,
        detectedAt: now,
      },
    },
    // Detection found Cursor but not Antigravity or Grok: renders the detect banner.
    detect: {
      ok: true,
      found: ["claude", "codex", "cursor"],
      complete: true,
      perMachine: [
        { machine: null, ok: true, found: ["claude"] },
        { machine: "devbox", ok: true, found: ["claude", "codex", "cursor"] },
      ],
      busy: false,
      manual: false,
      at: now,
    },
    activeSpaceProject: "app",
    history: {
      [claudeDefKey]: [
        { at: now - 12 * hr, rem: 1.0, resetMs: now + 2 * hr },
        { at: now - 6 * hr, rem: 0.99, resetMs: now + 2 * hr },
        { at: now - 2 * hr, rem: 0.98, resetMs: now + 2 * hr },
        { at: now, rem: 0.97, resetMs: now + 2 * hr },
      ],
      [claudeWorkKey]: [
        { at: now - 8 * hr, rem: 0.95, resetMs: now + 45 * 60 * 1000 },
        { at: now - 5 * hr, rem: 0.72, resetMs: now + 45 * 60 * 1000 },
        { at: now - 3 * hr, rem: 0.48, resetMs: now + 45 * 60 * 1000 },
        { at: now - 1 * hr, rem: 0.26, resetMs: now + 45 * 60 * 1000 },
        { at: now, rem: 0.14, resetMs: now + 45 * 60 * 1000 },
      ],
    },
    snapshots: {
      [accountCacheKey(null, "antigravity", "default")]: {
        providerId: "antigravity",
        profileId: "default",
        machine: null,
        account: null,
        fetchedAt: now,
        lowestRemaining: 0.95,
        nextResetMs: now + 4 * hr,
        summary: "95%",
        note: "Sample quota description for static render check.",
        credits: { label: "AI CREDITS", display: "0", sub: "Overage pool", remaining: 0 },
        groups: [
          {
            id: "gemini-models",
            name: "Gemini Models",
            description: "Models within this group: Gemini 4 Neon, Gemini 4 Carbon",
            lowestRemaining: 0.95,
            buckets: [
              { id: "gemini-5h", name: "5-Hour Window", window: "5h", remainingFraction: 0.95, resetMs: now + 4 * hr },
              { id: "gemini-weekly", name: "Weekly Window", window: "weekly", remainingFraction: 0.98, resetMs: now + 6 * 24 * hr },
            ],
          },
        ],
      },
      [claudeDefKey]: {
        providerId: "claude",
        profileId: "default",
        machine: null,
        account: { email: "personal@example.com", plan: "Max 5x" },
        fetchedAt: now,
        lowestRemaining: 0.97,
        nextResetMs: now + 2 * hr,
        summary: "97%",
        credits: { label: "PLAN & EXTRA", display: "Max 5x", sub: "Extra usage off" },
        groups: [
          {
            id: "claude-subscription",
            name: "Claude Subscription",
            lowestRemaining: 0.97,
            buckets: [
              { id: "five-hour", name: "5-Hour Session Window", window: "5h", remainingFraction: 0.97, resetMs: now + 2 * hr },
              { id: "seven-day", name: "7-Day Weekly Window", window: "weekly", remainingFraction: 1.0, resetMs: now + 6 * 24 * hr },
            ],
          },
        ],
      },
      [claudeWorkKey]: {
        providerId: "claude",
        profileId: "work",
        profileLabel: "Work",
        machine: null,
        account: { email: "work@example.com", plan: "Pro" },
        fetchedAt: now,
        lowestRemaining: 0.14,
        nextResetMs: now + 45 * 60 * 1000,
        summary: "14%",
        credits: { label: "PLAN & EXTRA", display: "Pro", sub: "Extra usage off" },
        groups: [
          {
            id: "claude-subscription",
            name: "Claude Subscription",
            lowestRemaining: 0.14,
            buckets: [
              { id: "five-hour", name: "5-Hour Session Window", window: "5h", remainingFraction: 0.14, resetMs: now + 45 * 60 * 1000 },
              { id: "seven-day", name: "7-Day Weekly Window", window: "weekly", remainingFraction: 0.78, resetMs: now + 5 * 24 * hr },
            ],
          },
        ],
      },
      [accountCacheKey(null, "grok", "default")]: {
        providerId: "grok",
        profileId: "default",
        machine: null,
        account: { email: "user@example.com", plan: "Free" },
        fetchedAt: now,
        lowestRemaining: 0.975,
        nextResetMs: now + 10 * 24 * hr,
        summary: "98%",
        credits: { label: "PLAN & PAYG", display: "Free", sub: "Pay-as-you-go off" },
        groups: [
          {
            id: "grok-plan",
            name: "Free Plan",
            lowestRemaining: 0.975,
            buckets: [
              { id: "grok-primary", name: "Plan Usage Limit", window: "plan", remainingFraction: 0.975, resetMs: now + 10 * 24 * hr },
            ],
          },
        ],
      },
      [accountCacheKey(null, "codex", "default")]: {
        providerId: "codex",
        profileId: "default",
        machine: null,
        account: { email: "user@example.com", plan: "Plus" },
        fetchedAt: now,
        lowestRemaining: 0.99,
        nextResetMs: now + 4 * hr,
        summary: "99%",
        credits: { label: "RESET CREDITS", display: "2", sub: "Plus · Free full resets" },
        groups: [
          {
            id: "codex",
            name: "Codex",
            lowestRemaining: 0.99,
            buckets: [
              { id: "codex-primary", name: "5-Hour Window", window: "5h", remainingFraction: 0.99, resetMs: now + 4 * hr },
              { id: "codex-secondary", name: "Weekly Window", window: "weekly", remainingFraction: 0.99, resetMs: now + 6 * 24 * hr },
            ],
          },
        ],
      },
    },
    health: {
      local: {
        machine: null,
        fetchedAt: now,
        cpu: { load1: 1.1, cpus: 12, pct: 9 },
        mem: { usedGb: 12.4, totalGb: 32, pct: 39 },
        swap: { usedGb: 1.2, totalGb: 4.0, pct: 30 },
        disk: { usedGb: 310, totalGb: 512, freeGb: 202, pct: 61 },
        tailscale: { connected: true, ip: "100.64.0.1" },
      },
    },
    tokens: {
      local: {
        machine: null,
        fetchedAt: now,
        today: { tokens: 12400000, cacheHitPct: 96, costUsd: 18.4, cacheSavedUsd: 26.8, turns: 142 },
        week: { tokens: 48200000, cacheHitPct: 95, costUsd: 74.2, cacheSavedUsd: 118.4, turns: 510 },
        month: { tokens: 126500000, cacheHitPct: 95, costUsd: 162.8, cacheSavedUsd: 294.6, turns: 1380 },
        byProvider: {
          claude: {
            today: { tokens: 9800000, cacheHitPct: 97, costUsd: 16.5, turns: 102 },
            week: { tokens: 38000000, cacheHitPct: 96, costUsd: 66.1, turns: 390 },
            month: { tokens: 98000000, cacheHitPct: 96, costUsd: 141.0, turns: 990 },
          },
          codex: {
            today: { tokens: 2600000, cacheHitPct: 92, costUsd: 1.9, turns: 40 },
            week: { tokens: 10200000, cacheHitPct: 91, costUsd: 8.1, turns: 120 },
            month: { tokens: 28500000, cacheHitPct: 91, costUsd: 21.8, turns: 390 },
          },
        },
        topProjects: [
          { name: "app", todayUsd: 12.4, todayTokens: 8200000, todayCachePct: 96, costUsd: 42.3, tokens: 25000000 },
          { name: "dotfiles", todayUsd: 6.0, todayTokens: 4200000, todayCachePct: 95, costUsd: 19.8, tokens: 14000000 },
        ],
        byProject: {
          app: { name: "app", todayUsd: 12.4, todayTokens: 8200000, todayCachePct: 96, costUsd: 42.3, tokens: 25000000 },
          dotfiles: { name: "dotfiles", todayUsd: 6.0, todayTokens: 4200000, todayCachePct: 95, costUsd: 19.8, tokens: 14000000 },
        },
        topModels: [
          { model: "claude-sonnet-4-6", provider: "claude", costUsd: 49.4, tokens: 28400000 },
          { model: "claude-opus-4-6", provider: "claude", costUsd: 16.7, tokens: 9600000 },
          { model: "gpt-5.4-codex", provider: "codex", costUsd: 8.1, tokens: 10200000 },
        ],
        daily: Array.from({ length: 28 }, (_, i) => {
          const d = new Date(now - (27 - i) * 86400 * 1000).toISOString().slice(0, 10);
          const pattern = [0, 4.2, 11.8, 7.5, 16.4, 2.1, 0, 8.9, 14.2, 19.6, 6.3, 12.1, 3.8, 0, 9.4, 15.7, 22.4, 11.2, 8.6, 5.1, 0, 10.3, 13.5, 7.8, 17.2, 14.9, 9.1, 18.4];
          const costUsd = pattern[i] || 0;
          return { date: d, costUsd, tokens: Math.round(costUsd * 650000), turns: Math.round(costUsd * 7) };
        }),
      },
    },
    localLlm: {
      local: {
        machine: null,
        fetchedAt: now,
        models: [
          {
            model: "qwen2.5-coder:32b",
            runtime: "ollama",
            openRouter: { id: "qwen/qwen3-coder-30b-a3b-instruct", inPerM: 0.07, outPerM: 0.28 },
            today: { input: 620000, output: 140000, tokens: 760000, turns: 28 },
            week: { input: 3400000, output: 780000, tokens: 4180000, turns: 152 },
            month: { input: 8900000, output: 2100000, tokens: 11000000, turns: 410 },
          },
          {
            model: "deepseek-r1-32b-mlx",
            runtime: "lmstudio",
            openRouter: { id: "deepseek/deepseek-r1-0528", inPerM: 0.5, outPerM: 2.15 },
            today: { input: 240000, output: 85000, tokens: 325000, turns: 12 },
            week: { input: 1150000, output: 390000, tokens: 1540000, turns: 64 },
            month: { input: 2900000, output: 950000, tokens: 3850000, turns: 160 },
          },
        ],
      },
    },
  };
}

export default class AIUsageMonitor extends View {
  isBarMode() {
    return this.isBar || props()?.mode === "bar";
  }

  isSidebarMode() {
    return props()?.mode === "sidebar";
  }

  isPanelMode() {
    return props()?.mode === "panel";
  }

  init(initialProps, cx) {
    this.handle = cx.focus_handle();
    const p = props() || initialProps || {};
    this.isBar = p?.mode === "bar";
    const prefs = this.readPrefs();
    this.selectedId = p?.provider || prefs.selectedId || "all";
    this.localMachineOverride = p?.machine ?? null;
    this.showInfo = false;
    this.showSettings = Boolean(p?.settings);
    this.settingsTab = p?.settingsTab || "general";
    this.showProviderPicker = false;
    this.lastWindowTitle = undefined;
    this.providerDrag = null;
    this.privacyMsg = null;
    this.webhookStatusMsg = null;
    this.draftProvider = "claude";
    this.draftMachine = "local";
    this.profileStatusMsg = null;
    this.profileErrorMsg = null;
    this.savingProfile = false;
    this.exportStatusMsg = null;
    this.layoutSetupBusy = false;
    this.layoutSetupMsg = null;
    this.layoutSetupError = null;
    this.profileLabelInput = InputState.new({ placeholder: "Label (e.g. Work, Personal)" });
    this.profileDirInput = InputState.new({ placeholder: "Config dir (e.g. ~/.claude-work)" });
    this.loading = {};
    this.loadingHealth = {};
    this.loadingTokens = {};
    this.loadingLocalLlm = {};
    this.loadingIncidents = false;
    this.loadingPrices = false;
    this.lastPollAt = {};
    this.lastHealthPollAt = {};
    this.lastTokensPollAt = {};
    this.lastLocalLlmPollAt = {};
    this.lastIncidentsPollAt = 0;
    this.copiedUntil = 0;
    this.lastBarHidden = null;
    this.lastBarWidth = null;
    this.lastSidebarHeight = null;
    this.now = Date.now();
    this.checkFixtures = null;
    this.accountsState = {};
    this.heldLeases = new Map();
    this.heldLeaseTasks = new Map();
    this.leaseSequence = 0;
    this.accountsRead = 0;
    this.accountsSaveSeen = undefined;
    this.lastScopeKey = this.scopeKey();

    if (checking()) {
      this.checkFixtures = buildCheckFixtures(this.now);
      return;
    }

    // Hydrate shared history from persisted 24h localStorage on first startup,
    // dropping anything past the rolling window from both.
    // Delete legacy rows whose keys contained literal profile and machine identifiers.
    const opaqueKey = /^(?:local|host-[a-f0-9]{16})::[^:]+::(?:default|profile-[a-f0-9]{16})$/;
    const keepOpaqueEntries = (data) => Object.fromEntries(
      Object.entries(data).filter(([key]) => opaqueKey.test(key)),
    );
    const persisted = pruneHistoryMap(keepOpaqueEntries(readLocalHistory()));
    for (const key of [SHARED_SNAPSHOTS_KEY, SHARED_ERRORS_KEY, SHARED_BACKOFF_KEY, SHARED_SWITCH_DISMISS_KEY]) {
      const existing = readSharedObject(key, {});
      const kept = keepOpaqueEntries(existing);
      if (Object.keys(kept).length !== Object.keys(existing).length) setShared(key, kept);
    }
    writeLocalHistory(persisted);
    const existingSharedHist = pruneHistoryMap(keepOpaqueEntries(readSharedObject(SHARED_HISTORY_KEY, {})));
    setShared(SHARED_HISTORY_KEY, Object.keys(existingSharedHist).length ? existingSharedHist : persisted);
    if (Object.keys(readSharedObject("ai-usage-monitor.agent-limits.v1", {})).length) {
      setShared("ai-usage-monitor.agent-limits.v1", {});
    }
    if (Object.keys(readSharedObject("ai-usage-monitor.errors.v4", {})).length) {
      setShared("ai-usage-monitor.errors.v4", {});
    }
    const priceCache = this.readPriceCache();
    if (priceCache.error && priceCache.error !== "Could not refresh API prices.") {
      setShared(SHARED_PRICES_KEY, { ...priceCache, error: "Could not refresh API prices." });
    }
    const detection = readSharedObject("ai-usage-monitor.detect.v2", {});
    if (Object.keys(detection).length) setShared("ai-usage-monitor.detect.v2", {});
    for (const key of [LEGACY_ACCOUNTS_KEY, "ai-usage-monitor.inflight.v1", "ai-usage-monitor.commit-gen.v1"]) {
      if (shared(key)) setShared(key, null);
    }
    this.purgeDisallowedLogStats();
    if (!this.readPrefs().showEmails) this.scrubStoredIdentities();
    this.pruneForeignShortcut(cx);

    cx.spawn(async (cx) => {
      for (;;) {
        const cmd = await nextCommand();
        if (cmd === "focus" && !this.isBarMode()) {
          this.handle.focus();
        } else if (cmd === "refresh") {
          // Every shown copy gets palette commands: let one of them act.
          if (this.claimCommand("refresh")) {
            this.refreshAccountsConfig(cx, true);
            this.refreshAll(cx, true);
          }
        } else if (cmd === "copy") {
          if (this.claimCommand("copy")) this.copySummary(cx);
        }
        cx.notify();
      }
    });

    cx.timer.every(CLOCK_TICK_MS, (cx) => {
      if (window()?.visible === false) return;
      this.now = Date.now();
      this.lastScopeKey = this.scopeKey();
      this.refreshAccountsConfig(cx, false);
      const currentPrefs = this.readPrefs();
      if (currentPrefs.refreshIntervalMin > 0) {
        this.refreshAll(cx, false);
        return;
      }
      this.syncBarLayout();
      this.syncWindowTitle();
      cx.notify();
    });

    cx.timer.every(1000, (cx) => {
      if (window()?.visible === false) return;
      const save = shared(ACCOUNTS_SAVE_KEY);
      if (save !== this.accountsSaveSeen && !this.accountsReadPending) this.refreshAccountsConfig(cx, true);
      const currentKey = this.scopeKey();
      if (currentKey !== this.lastScopeKey) {
        this.lastScopeKey = currentKey;
        this.refreshAll(cx, false);
        this.syncBarLayout();
        cx.notify();
      } else if (this.isBarMode() || this.isSidebarMode()) {
        this.syncBarLayout();
      } else if (Date.now() - this.now >= 5000) {
        const now = Date.now();
        const hasWarmCache = Object.values(this.readAgentSpend()).some(
          (s) => s?.cacheAt && s?.cacheTtlMs && s.cacheAt + s.cacheTtlMs > now,
        );
        if (hasWarmCache) {
          this.now = now;
          cx.notify();
        }
      }
    });

    this.refreshAccountsConfig(cx, true);
    this.syncBarLayout();
    this.syncWindowTitle();
    if (!this.detectHandled() && !this.detectState()) {
      this.runDetection(cx);
    }
    this.syncLogWatch(cx);
    cx.timer.every(LOG_WATCH_LEASE_MS / 3, (cx) => this.syncLogWatch(cx));

    cx.timer.every(AGENT_SCAN_MS, (cx) => {
      cx.spawn(async (cx) => this.scanAgents(cx));
    });
    cx.timer.every(AGENT_SPEND_MS, (cx) => {
      if (window()?.visible === false) return;
      if (this.claimCommand("agent-spend", AGENT_SPEND_MS - 5000)) {
        cx.spawn(async (cx) => this.refreshAgentSpend(cx));
      }
    });
    if (this.claimCommand("agent-spend", 5000)) {
      cx.spawn(async (cx) => this.refreshAgentSpend(cx));
    }
  }

  /**
   * Live token & cost stats: watch the local agent log folders and rescan a
   * few seconds after writes stop. Nothing is watched until local stats are
   * turned on, and only one copy (holding a shared lease it renews) watches;
   * when that copy closes its lease runs out and another takes over. Turning
   * local stats off stops the watches. Remote machines keep the timer.
   */
  syncLogWatch(cx) {
    if (checking()) return;
    const want = this.logsAllowed(null) && this.claimLogWatch();
    if (want && !this.logWatch) this.startLogWatch(cx);
    else if (!want && this.logWatch) this.stopLogWatch();
  }

  claimLogWatch() {
    const now = Date.now();
    const cur = readSharedObject(SHARED_LOG_WATCH_KEY, {});
    if (cur.owner && cur.owner !== COPY_ID && cur.untilMs > now) return false;
    setShared(SHARED_LOG_WATCH_KEY, { owner: COPY_ID, untilMs: now + LOG_WATCH_LEASE_MS });
    return readSharedObject(SHARED_LOG_WATCH_KEY, {}).owner === COPY_ID;
  }

  stopLogWatch() {
    const w = this.logWatch;
    this.logWatch = null;
    if (!w) return;
    w.stopped = true;
    for (const handle of w.handles) {
      try {
        handle.cancel();
      } catch {
        // Already settled.
      }
    }
    w.handles.clear();
    const cur = readSharedObject(SHARED_LOG_WATCH_KEY, {});
    if (cur.owner === COPY_ID) setShared(SHARED_LOG_WATCH_KEY, {});
  }

  startLogWatch(cx) {
    if (checking() || this.logWatch) return;
    const h = (home() || "").replace(/\/+$/, "");
    if (!h) return;
    const w = { stopped: false, handles: new Set() };
    this.logWatch = w;
    this.logWatchDirty = false;
    this.logWatchSettleAt = 0;
    // One loop rescans once writes have settled (a full scan takes ~50ms).
    cx.spawn(async (cx) => {
      while (!w.stopped) {
        await cx.sleep(1000);
        if (w.stopped) break;
        if (!this.logsAllowed(null) || readSharedObject(SHARED_LOG_WATCH_KEY, {}).owner !== COPY_ID) {
          this.stopLogWatch();
          break;
        }
        if (this.logWatchDirty && Date.now() >= this.logWatchSettleAt) {
          this.logWatchDirty = false;
          await this.rescanLocalTokens(cx);
        }
      }
    });
    for (const rel of WATCHED_LOG_DIRS) {
      const dir = `${h}/${rel}`;
      cx.spawn(async (cx) => {
        while (!w.stopped) {
          let handle = null;
          try {
            handle = watchFolder(dir);
            w.handles.add(handle);
            const changed = await handle;
            if (!w.stopped && changed.length) this.onLogsChanged();
            // Nothing changed: the watch was reclaimed (or the folder can't be
            // watched). Pause before re-arming so this never spins.
            else if (!w.stopped) await cx.sleep(LOG_WATCH_IDLE_RETRY_MS);
          } catch {
            // Missing folder, or Herdr's watch limit: try again later.
            if (!w.stopped) await cx.sleep(LOG_WATCH_RETRY_MS);
          } finally {
            if (handle) w.handles.delete(handle);
          }
        }
      });
    }
  }

  onLogsChanged() {
    if (!this.logsAllowed(null)) return;
    this.logWatchDirty = true;
    this.logWatchSettleAt = Date.now() + LOG_WATCH_SETTLE_MS;
  }

  /** Rescans this computer's agent logs after a change; one copy does it. */
  async rescanLocalTokens(cx) {
    if (!this.logsAllowed(null)) return;
    // Stats are stored per machine, so the watching copy rescans this computer's
    // logs even while it shows a remote space.
    if (this.loadingTokens.local) return;
    if (!this.claimCommand("log-rescan", LOG_WATCH_SETTLE_MS - 1000)) return;
    const lease = this.claimInflight("tokens::local", cx);
    if (!lease) {
      this.onLogsChanged(); // A scan is running elsewhere: try again once it settles.
      return;
    }
    this.loadingTokens.local = true;
    this.lastTokensPollAt.local = Date.now();
    try {
      if (!(await this.confirmInflight("tokens::local", lease, cx))) return;
      const revision = shared(SHARED_LOG_REVISION);
      const data = await fetchLocalTokens({ exec, machine: null, prices: this.livePrices() });
      if (!this.ownsInflight("tokens::local", lease) || revision !== shared(SHARED_LOG_REVISION) || !this.logsAllowed(null)) return;
      this.writeTokens(null, data);
      await this.refreshAgentSpend(cx);
    } catch {
      // Optional local stats; the timer tries again.
    } finally {
      this.releaseInflight("tokens::local", lease);
      this.loadingTokens.local = false;
      cx.notify();
    }
  }

  // ---------------------------------------------------------------------------
  // Provider auto-detect (first run, and "Detect" in the provider picker)
  // ---------------------------------------------------------------------------

  /**
   * Probes every machine Herdr is connected to (this computer and each remote
   * host, where agents usually run) for installed AI tools and API keys, and
   * merges the results. One copy runs it.
   */
  runDetection(cx, { manual = false } = {}) {
    if (checking() || !this.claimCommand("detect")) return;
    const machinesList = [null, ...this.availableMachines()];
    const revision = shared(SHARED_CACHE_REVISION);
    setShared(SHARED_DETECT_KEY, { busy: true, manual, at: Date.now(), machines: machinesList });
    if (manual) this.setDetectHandled(false);
    cx.notify();
    cx.spawn(async (cx) => {
      const ids = PROVIDERS.map((p) => p.id);
      const perMachine = await Promise.all(
        machinesList.map(async (machine) => ({
          machine,
          ...(await detectProviders(exec, machine, ids, knownAgents)),
        })),
      );
      const reached = perMachine.filter((r) => r.ok);
      const found = ids.filter((id) => reached.some((r) => r.found.includes(id)));
      const res = {
        ok: reached.length > 0,
        found,
        perMachine,
        // A machine we couldn't ask might have any provider: then nothing is hidden.
        complete: reached.length === perMachine.length,
        error: reached.length ? null : perMachine.map((r) => r.error).filter(Boolean)[0] || "no machine answered",
      };
      if (revision !== shared(SHARED_CACHE_REVISION)) return;
      setShared(SHARED_DETECT_KEY, { ...res, busy: false, manual, at: Date.now() });
      // Nothing to suggest: don't show a banner, and don't probe again on startup.
      if (res.ok && !this.detectionPlan()?.changed) {
        if (!manual) this.setDetectHandled(true);
      }
      cx.notify();
    });
  }

  /** Set once the first-run suggestion was applied, dismissed or had nothing to suggest. */
  detectHandled() {
    if (this.checkFixtures) return false;
    return localStorage.getItem(DETECT_HANDLED_KEY) === "1";
  }

  setDetectHandled(on) {
    if (on) localStorage.setItem(DETECT_HANDLED_KEY, "1");
    else localStorage.removeItem(DETECT_HANDLED_KEY);
  }

  /** Latest detection state; a probe that never finished (app quit mid-run) counts as none. */
  detectState() {
    if (this.checkFixtures) return this.checkFixtures.detect;
    const d = readSharedObject(SHARED_DETECT_KEY, null);
    if (d?.busy && !(Date.now() - (d.at || 0) < 60000)) return null;
    return d;
  }

  /** The change the latest detection suggests, or null without a successful result. */
  detectionPlan() {
    const d = this.detectState();
    if (!d?.ok || !Array.isArray(d.found)) return null;
    return planDetection({
      enabled: this.readPrefs().enabledProviders,
      // A provider that is returning usage works, wherever its CLI lives.
      found: [...new Set([...d.found, ...this.workingProviders()])],
      complete: d.complete !== false,
      order: PROVIDERS.map((p) => p.id),
      keep: this.readCustomAccounts().filter((a) => a.enabled !== false).map((a) => a.provider),
    });
  }

  /** Providers with a successful usage reading in the last 7 days, on any machine. */
  workingProviders() {
    const cutoff = Date.now() - 7 * 86400 * 1000;
    const ids = new Set();
    for (const snap of Object.values(this.readSnapshots())) {
      if (snap?.providerId && (snap.fetchedAt || 0) > cutoff) ids.add(snap.providerId);
    }
    return [...ids];
  }

  applyDetection(cx) {
    const plan = this.detectionPlan();
    if (!plan) return;
    this.setDetectHandled(true);
    const patch = { enabledProviders: plan.next };
    if (plan.hide.includes(this.selectedId)) {
      this.selectedId = "all";
      patch.selectedId = "all";
    }
    this.updatePrefs(patch);
    for (const id of plan.add) this.refreshProvider(id, cx, false);
    if (plan.add.length) this.refreshIncidents(cx, true);
    this.syncBarLayout();
    this.syncWindowTitle();
    cx.notify();
  }

  renderDetectHint(t) {
    const d = this.detectState();
    if (!d || this.detectHandled()) return null;
    const names = (ids) => ids.map((id) => getProvider(id).shortName).join(", ");
    const where = (m) => (m ? machineName(m) : "this computer");
    const machinesText = (list) => {
      const labels = (list || [null]).map(where);
      return labels.length <= 2 ? labels.join(" and ") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
    };
    // Which machines each found provider is on, when there's more than one machine.
    const foundOn = (id) => {
      const per = (d.perMachine || []).filter((r) => r.ok && r.found.includes(id));
      return d.perMachine?.length > 1 && per.length ? ` (${per.map((r) => where(r.machine)).join(", ")})` : "";
    };
    let text;
    let plan = null;
    if (d.busy) {
      text = `Looking for AI tools and API keys on ${machinesText(d.machines)}…`;
    } else if (!d.ok) {
      text = `Couldn't check for AI tools: ${d.error}`;
    } else {
      const unreachable = (d.perMachine || []).filter((r) => !r.ok).map((r) => where(r.machine));
      const checked = `Checked ${machinesText((d.perMachine || []).filter((r) => r.ok).map((r) => r.machine))}.`;
      const skipped = unreachable.length
        ? ` Couldn't reach ${unreachable.join(", ")}, so nothing will be hidden.`
        : "";
      plan = this.detectionPlan();
      if (!plan?.changed) {
        if (!d.manual) return null;
        const shown = [...new Set([...d.found, ...this.workingProviders()])];
        text = shown.length
          ? `${checked} Everything found is already shown: ${shown.map((id) => getProvider(id).shortName + foundOn(id)).join(", ")}.${skipped}`
          : `${checked} No AI tools or API keys found.${skipped} Use + to pick providers.`;
        plan = null;
      } else {
        const parts = [checked];
        if (plan.add.length) parts.push(`Found ${plan.add.map((id) => getProvider(id).shortName + foundOn(id)).join(", ")}.`);
        if (plan.hide.length) parts.push(`Not found anywhere: ${names(plan.hide)}.`);
        text = `${parts.join(" ")}${skipped} Show only what was found?`;
      }
    }
    const stop = (_e, cx) => cx.stop_propagation();
    const btn = (id, label, primary, onClick) =>
      div()
        .id(id)
        .px(8)
        .h(22)
        .flex()
        .items_center()
        .rounded(6)
        .border(1)
        .border_color(primary ? t.accent : t.border)
        .bg(primary ? t.solid : t.background)
        .text_size(10.5)
        .text_color(primary ? t.solid_foreground : t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(primary ? t.accent : t.hover))
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => onClick(cx))
        .child(label);
    const dismiss = (cx) => {
      this.setDetectHandled(true);
      cx.notify();
    };
    return h_flex()
      .id("detect-hint")
      .p(10)
      .gap(8)
      .items_center()
      .justify_between()
      .rounded(8)
      .border(1)
      .border_color(t.border)
      .bg(t.surface)
      .child(div().flex_1().min_w(0).text_size(11).text_color(t.muted).child(text))
      .when(!d.busy, (el) =>
        el.child(
          h_flex()
            .gap(6)
            .when(Boolean(plan), (row) =>
              row.child(btn("detect-apply", "Show these", true, (cx) => this.applyDetection(cx))),
            )
            .child(btn("detect-dismiss", plan ? "Keep as is" : "OK", false, dismiss)),
        ),
      );
  }

  /** True for the first copy to claim `name` within a short window (shared across copies). */
  claimCommand(name, windowMs = COMMAND_CLAIM_WINDOW_MS) {
    const now = Date.now();
    const prev = readSharedObject(SHARED_COMMAND_CLAIM_KEY, {});
    if (typeof prev[name] === "number" && now - prev[name] < windowMs) return false;
    setShared(SHARED_COMMAND_CLAIM_KEY, { ...prev, [name]: now });
    return true;
  }

  // ---------------------------------------------------------------------------
  // Shared State, Alert Preferences & Multi-Account Config
  // ---------------------------------------------------------------------------

  readPrefs() {
    const raw = readSharedObject(SHARED_PREFS_KEY, {});
    const threshold =
      typeof raw.alertThreshold === "number" && ALERT_THRESHOLDS.includes(raw.alertThreshold)
        ? raw.alertThreshold
        : 0.2;
    const refreshIntervalMin =
      typeof raw.refreshIntervalMin === "number" &&
      REFRESH_INTERVALS_MIN.includes(raw.refreshIntervalMin)
        ? raw.refreshIntervalMin
        : raw.autoRefresh === false
          ? 0
          : 5;
    const barDensity = BAR_DENSITIES.includes(raw.barDensity) ? raw.barDensity : "compact";
    const barWindow = VALID_BAR_WINDOWS.has(raw.barWindow) ? raw.barWindow : "min";
    const localLlmBaseline = VALID_LOCAL_BASELINES.has(raw.localLlmBaseline)
      ? raw.localLlmBaseline
      : "auto";
    const monthlyBudgetUsd =
      typeof raw.monthlyBudgetUsd === "number" &&
      MONTHLY_BUDGET_PRESETS.includes(raw.monthlyBudgetUsd)
        ? raw.monthlyBudgetUsd
        : this.checkFixtures
          ? 100
          : 0;
    const dailySpendAlertUsd =
      typeof raw.dailySpendAlertUsd === "number" &&
      DAILY_SPEND_ALERT_PRESETS.includes(raw.dailySpendAlertUsd)
        ? raw.dailySpendAlertUsd
        : 0;
    const sessionSpendAlertUsd =
      typeof raw.sessionSpendAlertUsd === "number" &&
      SESSION_SPEND_ALERT_PRESETS.includes(raw.sessionSpendAlertUsd)
        ? raw.sessionSpendAlertUsd
        : 0;
    const validIds = new Set(PROVIDERS.map((p) => p.id));
    const enabledProviders = Array.isArray(raw.enabledProviders)
      ? raw.enabledProviders.filter((id) => validIds.has(id))
      : DEFAULT_ENABLED_PROVIDERS;
    return {
      selectedId: raw.selectedId || "all",
      machineMode: raw.machineMode || "auto",
      autoRefresh: refreshIntervalMin > 0,
      refreshIntervalMin,
      barDensity,
      barWindow,
      barAgentPill: raw.barAgentPill !== false,
      localLlmBaseline,
      priceSource: raw.priceSource === "builtin" ? "builtin" : "live",
      alertThreshold: threshold,
      alertSound: raw.alertSound !== false,
      alertToast: raw.alertToast !== false,
      alertSystem: raw.alertSystem !== false,
      alertWebhook: raw.alertWebhook === true,
      alertLowQuota: raw.alertLowQuota !== false,
      alertReset: raw.alertReset !== false,
      alertIncidents: raw.alertIncidents !== false,
      alertSpend: dailySpendAlertUsd > 0 || sessionSpendAlertUsd > 0,
      dailySpendAlertUsd,
      sessionSpendAlertUsd,
      inspectAgentScreens: raw.inspectAgentScreens === true,
      switchHints: raw.switchHints !== false,
      windowTitleMode: WINDOW_TITLE_MODES.includes(raw.windowTitleMode) ? raw.windowTitleMode : "off",
      monthlyBudgetUsd,
      enabledProviders,
      showEmails: raw.showEmails === true,
      localLogs: raw.localLogs === "local" || raw.localLogs === "all" ? "local" : "off",
      remoteLogMachines: Array.isArray(raw.remoteLogMachines) ? raw.remoteLogMachines.filter((m) => typeof m === "string" && m) : [],
      exportDetails: raw.exportDetails === true,
      providerOrder: Array.isArray(raw.providerOrder)
        ? raw.providerOrder.filter((id) => validIds.has(id))
        : [],
    };
  }

  pollIntervalMs() {
    const mins = this.readPrefs().refreshIntervalMin;
    return (mins > 0 ? mins : 5) * 60 * 1000;
  }

  visibleProviders() {
    const enabled = new Set(this.readPrefs().enabledProviders);
    for (const acc of this.readCustomAccounts()) {
      if (acc.enabled !== false) enabled.add(acc.provider);
    }
    return this.orderedProviders().filter((p) => enabled.has(p.id));
  }

  /** Every provider in the person's order (dragged tabs/cards), then the default order. */
  orderedProviders() {
    const order = this.readPrefs().providerOrder;
    const rank = (id) => {
      const i = order.indexOf(id);
      return i === -1 ? order.length + PROVIDERS.findIndex((p) => p.id === id) : i;
    };
    return [...PROVIDERS].sort((a, b) => rank(a.id) - rank(b.id));
  }

  // ---------------------------------------------------------------------------
  // Privacy: local log reading (opt-in), clearing cached data
  // ---------------------------------------------------------------------------

  /** Whether token & cost stats may read agent logs on `machine` (null = this computer). */
  logsAllowed(machine) {
    if (this.checkFixtures) return true;
    const prefs = this.readPrefs();
    return machine ? prefs.remoteLogMachines.includes(machine) : prefs.localLogs === "local";
  }

  setLocalLogs(mode, cx) {
    if (!LOCAL_LOG_MODES.includes(mode)) return;
    this.updatePrefs({ localLogs: mode });
    localStorage.setItem(LOGS_CONSENT_DISMISSED_KEY, "1");
    this.syncLogWatch(cx);
    this.refreshLogPrivacy(cx);
  }

  setRemoteLogs(machine, enabled, cx) {
    const machines = new Set(this.readPrefs().remoteLogMachines);
    if (enabled) machines.add(machine);
    else machines.delete(machine);
    this.updatePrefs({ remoteLogMachines: [...machines] });
    this.refreshLogPrivacy(cx);
  }

  refreshLogPrivacy(cx) {
    setShared(SHARED_LOG_REVISION, (shared(SHARED_LOG_REVISION) || 0) + 1);
    this.purgeDisallowedLogStats();
    for (const m of this.targetMachines()) {
      this.refreshLocalTokens(cx, true, m);
      this.refreshLocalLlm(cx, true, m);
    }
    cx.spawn(async (cx) => this.refreshAgentSpend(cx));
    cx.notify();
  }

  purgeDisallowedLogStats() {
    const prefs = this.readPrefs();
    const known = [null, ...this.availableMachines(), ...(prefs.remoteLogMachines || [])];
    const byKey = new Map(known.map((m) => [machineStorageKey(m), m]));
    for (const key of [SHARED_TOKENS_KEY, SHARED_LOCAL_LLM_KEY, SHARED_AGENT_SPEND_KEY]) {
      const entries = Object.entries(readSharedObject(key, {}));
      const kept = entries.filter(([id, stats]) => {
        if (key === SHARED_AGENT_SPEND_KEY) return this.logsAllowed(stats.machine ?? null);
        // Keys are opaque (machineStorageKey): map them back through the known machines.
        return byKey.has(id) && this.logsAllowed(byKey.get(id));
      });
      if (kept.length !== entries.length) setShared(key, Object.fromEntries(kept));
    }
  }

  setAgentScreenInspection(enabled, cx) {
    setShared(SHARED_SCREEN_REVISION, (shared(SHARED_SCREEN_REVISION) || 0) + 1);
    this.updatePrefs({ inspectAgentScreens: enabled });
    if (!enabled) setShared(SHARED_LIMITS_KEY, {});
    cx.notify();
  }

  /** Forgets cached readings until the next scheduled or manual refresh. */
  clearCachedData(cx) {
    setShared(SHARED_CACHE_REVISION, (shared(SHARED_CACHE_REVISION) || 0) + 1);
    setShared(SHARED_LOG_REVISION, (shared(SHARED_LOG_REVISION) || 0) + 1);
    for (const key of [
      SHARED_SNAPSHOTS_KEY,
      SHARED_HISTORY_KEY,
      SHARED_HEALTH_KEY,
      SHARED_TOKENS_KEY,
      SHARED_LOCAL_LLM_KEY,
      SHARED_INCIDENTS_KEY,
      SHARED_ERRORS_KEY,
      SHARED_ALERTS_KEY,
      SHARED_BACKOFF_KEY,
      SHARED_DETECT_KEY,
      SHARED_AGENT_SPEND_KEY,
      SHARED_LIMITS_KEY,
      SHARED_SWITCH_DISMISS_KEY,
    ]) {
      setShared(key, {});
    }
    localStorage.removeItem(LOCAL_HISTORY_KEY);
    this.lastPollAt = {};
    this.lastHealthPollAt = {};
    this.lastTokensPollAt = {};
    this.lastLocalLlmPollAt = {};
    this.lastIncidentsPollAt = 0;
    this.privacyMsg = "Clearing cached log progress…";
    cx.spawn(async (cx) => {
      const machines = [null, ...this.readPrefs().remoteLogMachines];
      const results = await Promise.allSettled(machines.map((machine) => clearLogProgress({ exec, machine })));
      this.privacyMsg = results.some((result) => result.status === "rejected")
        ? "Usage data cleared. Some log progress files could not be removed."
        : "Cached data cleared. Monitoring will continue on the next refresh.";
      cx.notify();
    });
    this.syncWindowTitle();
    cx.notify();
  }

  /** Overview card asking before token stats read conversation logs. */
  renderLocalLogsConsent(t) {
    if (this.checkFixtures) return null;
    if (this.readPrefs().localLogs !== "off") return null;
    if (localStorage.getItem(LOGS_CONSENT_DISMISSED_KEY) === "1") return null;
    const stop = (_e, cx) => cx.stop_propagation();
    const btn = (id, label, primary, onClick) =>
      div()
        .id(id)
        .px(8)
        .h(22)
        .flex()
        .items_center()
        .rounded(6)
        .border(1)
        .border_color(primary ? t.accent : t.border)
        .bg(primary ? t.solid : t.background)
        .text_size(10.5)
        .text_color(primary ? t.solid_foreground : t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(primary ? t.accent : t.hover))
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => onClick(cx))
        .child(label);
    return v_flex()
      .id("local-logs-consent")
      .p(10)
      .gap(8)
      .rounded(8)
      .border(1)
      .border_color(t.border)
      .bg(t.surface)
      .child(div().text_size(11.5).font_medium().text_color(t.foreground).child("Token & cost stats"))
      .child(
        div()
          .text_size(11)
          .text_color(t.muted)
          .child(
            "Shows tokens, cache rate and API-equivalent cost by reading Claude Code, Codex, " +
              "Antigravity, Ollama and LM Studio logs. These files contain your conversations: only " +
              "counts, model names and project folder names are kept, and message text never leaves the file.",
          ),
      )
      .child(
        h_flex()
          .gap(6)
          .child(btn("logs-on-local", "Turn on for this computer", true, (cx) => this.setLocalLogs("local", cx)))
          .child(
            btn("logs-not-now", "Not now", false, (cx) => {
              localStorage.setItem(LOGS_CONSENT_DISMISSED_KEY, "1");
              cx.notify();
            }),
          ),
      );
  }

  resetProviderOrder(cx) {
    this.updatePrefs({ providerOrder: [] });
    this.syncBarLayout();
    cx.notify();
  }

  /** Moves provider `id` to where `targetId` is (before it when moving left, after when right). */
  moveProvider(id, targetId) {
    const ids = this.orderedProviders().map((p) => p.id);
    const next = reorderIds(ids, id, targetId);
    if (next.join() === ids.join()) return;
    this.updatePrefs({ providerOrder: next });
    this.syncBarLayout();
  }

  /**
   * Makes a provider tab or card draggable onto another to reorder. A press
   * starts tracking; hovering another provider marks it as the drop target;
   * releasing anywhere drops. A plain click (no other provider hovered) still
   * reaches the element's own on_click.
   */
  withProviderDrag(el, id, t) {
    const d = this.providerDrag;
    const dragging = Boolean(d?.moved);
    return el
      .on_mouse_down("left", () => {
        this.providerDrag = { id, over: null, moved: false };
      })
      .on_mouse_move((e, cx) => {
        const cur = this.providerDrag;
        if (!cur) return;
        if (e.pressed_button !== "left") {
          this.providerDrag = null;
          cx.notify();
          return;
        }
        const over = cur.id === id ? null : id;
        if (over !== cur.over) {
          cur.over = over;
          if (over) cur.moved = true;
          cx.notify();
        }
      })
      .on_window_mouse_up("left", (_e, cx) => {
        const cur = this.providerDrag;
        if (!cur) return;
        this.providerDrag = null;
        if (cur.moved && cur.over) this.moveProvider(cur.id, cur.over);
        cx.notify();
      })
      .when(dragging && d.id === id, (el) => el.opacity(0.45).cursor_grabbing())
      .when(dragging && d.over === id, (el) => el.border_color(t.accent).bg(t.selected));
  }

  toggleProviderVisibility(id, cx) {
    const prefs = this.readPrefs();
    const set = new Set(prefs.enabledProviders);
    const turningOn = !set.has(id);
    if (turningOn) set.add(id);
    else set.delete(id);

    const nextList = PROVIDERS.map((p) => p.id).filter((pid) => set.has(pid));
    const patch = { enabledProviders: nextList };
    if (!turningOn && this.selectedId === id) {
      this.selectedId = "all";
      patch.selectedId = "all";
    }
    this.updatePrefs(patch);
    if (turningOn) {
      this.refreshProvider(id, cx, false);
      this.refreshIncidents(cx, true);
    }
    this.syncBarLayout();
    cx.notify();
  }

  /** Settings -> Privacy: hiding scrubs stored readings; showing fetches them again. */
  setShowIdentities(on, cx) {
    this.updatePrefs({ showEmails: on });
    if (on) {
      this.refreshAll(cx, true);
    } else {
      this.scrubStoredIdentities();
    }
    cx.notify();
  }

  /** Drops emails, account names, and Tailscale IPs from stored readings (identities hidden). */
  scrubStoredIdentities() {
    const snaps = readSharedObject(SHARED_SNAPSHOTS_KEY, {});
    let changed = false;
    const next = {};
    for (const [k, v] of Object.entries(snaps)) {
      if (!v) continue;
      const { profileId, profileLabel, ...usage } = v;
      next[k] = privateSnapshot({ ...usage, account: stripIdentity(v.account) });
      changed ||= JSON.stringify(next[k]) !== JSON.stringify(v);
    }
    if (changed) setShared(SHARED_SNAPSHOTS_KEY, next);

    const healthMap = readSharedObject(SHARED_HEALTH_KEY, {});
    let healthChanged = false;
    const nextHealth = {};
    for (const [k, v] of Object.entries(healthMap)) {
      if (v?.tailscale?.ip) {
        nextHealth[k] = stripHealthIdentity(v);
        healthChanged = true;
      } else nextHealth[k] = v;
    }
    if (healthChanged) setShared(SHARED_HEALTH_KEY, nextHealth);
  }

  updatePrefs(patch) {
    const next = { ...this.readPrefs(), ...patch };
    setShared(SHARED_PREFS_KEY, next);
  }

  readCustomAccountsState() {
    if (this.checkFixtures) {
      return {
        accounts: this.checkFixtures.accounts,
        allAccounts: this.checkFixtures.accounts,
        customPrices: {},
        webhook: null,
        error: null,
      };
    }
    const raw = this.accountsState;
    const accounts = Array.isArray(raw.accounts) ? raw.accounts : [];
    const allAccounts = Array.isArray(raw.allAccounts) ? raw.allAccounts : accounts;
    const customPrices = raw.customPrices && typeof raw.customPrices === "object" ? raw.customPrices : {};
    const webhook = raw.webhook && typeof raw.webhook === "object" ? raw.webhook : null;
    return { accounts, allAccounts, customPrices, webhook, error: raw.error || null };
  }

  readCustomAccounts() {
    return this.readCustomAccountsState().accounts;
  }

  readCustomPrices() {
    return this.readCustomAccountsState().customPrices || {};
  }

  /** Public webhook summary (configured, service, format): never the URL, see parseWebhookConfig. */
  readWebhookConfig() {
    const wh = this.readCustomAccountsState().webhook;
    return wh && wh.configured === true ? wh : null;
  }

  accountsFilePath() {
    try {
      return `${appHome()}/${ACCOUNTS_FILENAME}`;
    } catch {
      return null;
    }
  }

  refreshAccountsConfig(cx, triggerSync = false) {
    const request = ++this.accountsRead;
    const saveBefore = shared(ACCOUNTS_SAVE_KEY);
    this.accountsReadPending = request;
    cx.spawn(async (cx) => {
      let dir = null;
      try {
        dir = appHome();
      } catch {
        dir = null;
      }
      const next = await loadAccountsConfig(readTextFile, dir);
      if (this.accountsReadPending === request) this.accountsReadPending = null;
      if (request !== this.accountsRead || shared(ACCOUNTS_SAVE_KEY) !== saveBefore) return;
      const prev = this.readCustomAccountsState();
      // An empty file is usually an editor mid-save, not "every profile was
      // removed": keep the profiles and their cached data until the file has
      // stayed empty for a while (then it was emptied on purpose).
      const hasPriorConfig =
        prev.allAccounts.length > 0 ||
        Object.keys(prev.customPrices || {}).length > 0 ||
        Boolean(prev.webhook);
      if (next.empty && hasPriorConfig) {
        const now = Date.now();
        if (!this.accountsEmptySince) this.accountsEmptySince = now;
        if (now - this.accountsEmptySince < ACCOUNTS_EMPTY_GRACE_MS) return;
      } else {
        this.accountsEmptySince = 0;
      }
      if (next.error) {
        this.accountsReady = false;
        this.accountsSaveSeen = saveBefore;
        if (prev.error !== next.error) {
          this.accountsState = { ...this.accountsState, error: next.error };
          cx.notify();
        }
        return;
      }
      this.accountsReady = true;
      this.accountsSaveSeen = saveBefore;
      const pricesChanged = JSON.stringify(prev.customPrices) !== JSON.stringify(next.customPrices);
      const changed =
        JSON.stringify(prev.allAccounts) !== JSON.stringify(next.allAccounts) ||
        pricesChanged ||
        JSON.stringify(prev.webhook) !== JSON.stringify(next.webhook) ||
        prev.error !== next.error;
      if (changed) {
        // An edit made outside the app gets a shared revision too, published in
        // the same step as the cache invalidation: a copy still holding the old
        // settings can then neither start a fetch (currentAccountEntry) nor
        // commit one (refreshEntry) until it has reloaded the file. The marker
        // is derived from the content, so copies that load the same file agree.
        if (this.invalidateChangedProfiles(prev.allAccounts, next.allAccounts)) {
          this.accountsSaveSeen = externalAccountsRevision(next);
          setShared(ACCOUNTS_SAVE_KEY, this.accountsSaveSeen);
        }
        this.accountsState = {
          accounts: next.accounts,
          allAccounts: next.allAccounts,
          customPrices: next.customPrices || {},
          webhook: next.webhook || null,
          error: next.error,
        };
        if (pricesChanged) this.repriceLocalStats(cx);
        if (triggerSync || next.accounts.length > 0) {
          this.refreshAll(cx, false);
        }
        this.syncBarLayout();
        cx.notify();
      } else if (triggerSync) {
        this.refreshAll(cx, false);
      }
    });
  }

  persistAccountsMutation(cx, mutator, successMessage, onSuccess = null) {
    if (this.savingProfile) return;
    this.savingProfile = true;
    this.profileErrorMsg = null;
    this.profileStatusMsg = null;
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const dir = appHome();
        const saved = await saveAccountsConfig(readTextFile, writeTextFile, dir, mutator);
        this.invalidateChangedProfiles(saved.previousAccounts, saved.allAccounts);
        ++this.accountsRead;
        this.accountsReadPending = null;
        this.accountsReady = true;
        this.accountsState = {
          accounts: saved.accounts,
          allAccounts: saved.allAccounts,
          customPrices: saved.customPrices || {},
          webhook: saved.webhook || null,
          error: null,
        };
        this.accountsSaveSeen = `${COPY_ID}:${this.accountsRead}`;
        setShared(ACCOUNTS_SAVE_KEY, this.accountsSaveSeen);
        if (typeof onSuccess === "function") onSuccess();
        this.profileStatusMsg = successMessage;
        this.refreshAll(cx, false);
        this.syncBarLayout();
      } catch (err) {
        this.profileErrorMsg = err?.message || String(err);
      } finally {
        this.savingProfile = false;
        cx.notify();
      }
    });
  }

  addDraftProfile(cx) {
    const label = (this.profileLabelInput.value() || "").trim();
    const configDir = (this.profileDirInput.value() || "").trim();
    if (!label && !configDir) {
      this.profileErrorMsg = "Enter a label or pick a profile folder first.";
      cx.notify();
      return;
    }
    const provider = this.draftProvider;
    const machine = this.draftMachine === "local" ? null : this.draftMachine;
    const dirBase = configDir.replace(/\/+$/, "").split("/").pop() || "";
    const slug = (label || dirBase || "profile")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const baseId = slug || `profile-${Date.now().toString(36).slice(-4)}`;

    this.persistAccountsMutation(
      cx,
      (list) => {
        const taken = new Set(
          list.filter((a) => a.provider === provider && a.machine === machine).map((a) => a.id),
        );
        let id = baseId;
        for (let n = 2; taken.has(id); n++) id = `${baseId}-${n}`;
        return [
          ...list,
          {
            id,
            provider,
            machine,
            label: label || id,
            configDir: configDir || null,
            env: null,
            enabled: true,
          },
        ];
      },
      "Saved profile",
      () => {
        this.profileLabelInput.set_value("");
        this.profileDirInput.set_value("");
        const enabled = new Set(this.readPrefs().enabledProviders);
        if (!enabled.has(provider)) {
          enabled.add(provider);
          this.updatePrefs({
            enabledProviders: PROVIDERS.map((p) => p.id).filter((pid) => enabled.has(pid)),
          });
        }
      },
    );
  }

  pickProfileFolder(cx) {
    cx.spawn(async (cx) => {
      try {
        const picked = await pickFolder({ prompt: "Select Profile Folder" });
        if (picked) {
          const h = home();
          const compact = h && picked.startsWith(`${h}/`) ? `~${picked.slice(h.length)}` : picked;
          this.profileDirInput.set_value(compact);
          if (!(this.profileLabelInput.value() || "").trim()) {
            const base = compact.replace(/\/+$/, "").split("/").pop() || "";
            const cleaned = base.replace(/^\.?(claude|codex|grok|antigravity|gemini)[-_]?/i, "");
            if (cleaned) {
              this.profileLabelInput.set_value(
                cleaned.charAt(0).toUpperCase() + cleaned.slice(1),
              );
            }
          }
          cx.notify();
        }
      } catch (err) {
        this.profileErrorMsg = err?.message || String(err);
        cx.notify();
      }
    });
  }

  /**
   * Profile edits match on provider + machine + id, never on a list position:
   * the file may have changed since the list on screen was loaded.
   */
  toggleProfileEnabled(cx, profile) {
    this.persistAccountsMutation(
      cx,
      (list) => list.map((p) => (sameProfile(p, profile) ? { ...p, enabled: p.enabled === false } : p)),
      "Updated profile",
    );
  }

  invalidateChangedProfiles(previous, remaining) {
    const profiles = [...previous, ...remaining];
    const machinesList = [...new Set([null, ...this.availableMachines(),
      ...profiles.map((profile) => profile.machine).filter((machine) => machine && machine !== "*")])];
    const providers = new Set(profiles.map((p) => p.provider));
    const signature = (entry) => JSON.stringify([
      entry.configDir, entry.env, entry.credentialError, entry.invalidEndpoint || false, entry.invalidEnv || false,
    ]);
    const invalidated = new Set();
    for (const provider of providers) {
      const before = resolveProviderEntries(provider, machinesList, previous);
      const after = new Map(resolveProviderEntries(provider, machinesList, remaining).map((entry) => [entry.key, entry]));
      for (const entry of before) {
        const next = after.get(entry.key);
        if (!next || signature(entry) !== signature(next)) invalidated.add(entry.key);
      }
    }
    if (!invalidated.size) return false;
    setShared(SHARED_CACHE_REVISION, (shared(SHARED_CACHE_REVISION) || 0) + 1);
    for (const id of invalidated) delete this.lastPollAt[id];
    for (const key of [SHARED_SNAPSHOTS_KEY, SHARED_HISTORY_KEY, SHARED_ERRORS_KEY, SHARED_BACKOFF_KEY]) {
      const existing = readSharedObject(key, {});
      const kept = Object.fromEntries(Object.entries(existing).filter(([id]) => !invalidated.has(id)));
      setShared(key, kept);
      if (key === SHARED_HISTORY_KEY) writeLocalHistory(kept);
    }
    return true;
  }

  deleteProfileAt(cx, profile) {
    this.persistAccountsMutation(
      cx,
      (list) => list.filter((p) => !sameProfile(p, profile)),
      "Removed profile",
    );
  }

  readSnapshots() {
    if (this.checkFixtures) return this.checkFixtures.snapshots;
    return readSharedObject(SHARED_SNAPSHOTS_KEY, {});
  }

  writeSnapshot(key, snapshot) {
    // While identities are hidden, emails and account names are never stored.
    if (!this.readPrefs().showEmails) {
      const { profileId, profileLabel, ...usage } = snapshot;
      snapshot = privateSnapshot({ ...usage, account: stripIdentity(snapshot.account) });
    }
    const prev = readSharedObject(SHARED_SNAPSHOTS_KEY, {});
    setShared(SHARED_SNAPSHOTS_KEY, { ...prev, [key]: snapshot });
  }

  deleteSnapshot(key) {
    const prev = readSharedObject(SHARED_SNAPSHOTS_KEY, {});
    if (!(key in prev)) return;
    const next = { ...prev };
    delete next[key];
    setShared(SHARED_SNAPSHOTS_KEY, next);
  }

  readHistory() {
    if (this.checkFixtures) return this.checkFixtures.history;
    return readSharedObject(SHARED_HISTORY_KEY, {});
  }

  recordHistory(key, snapshot) {
    if (!snapshot || typeof snapshot.lowestRemaining !== "number") return;
    const all = readSharedObject(SHARED_HISTORY_KEY, {});
    const list = Array.isArray(all[key]) ? [...all[key]] : [];
    const now = snapshot.fetchedAt || Date.now();
    const rem = clampFraction(snapshot.lowestRemaining);
    const last = list[list.length - 1];
    if (!last || Math.abs(last.rem - rem) >= 0.005 || now - last.at >= 15 * 60 * 1000) {
      list.push({ at: now, rem, resetMs: snapshot.nextResetMs || null });
      const nextMap = pruneHistoryMap({ ...all, [key]: list.slice(-96) }, now);
      setShared(SHARED_HISTORY_KEY, nextMap);
      writeLocalHistory(nextMap);
    }
  }

  readHealthMap() {
    if (this.checkFixtures) return this.checkFixtures.health;
    return readSharedObject(SHARED_HEALTH_KEY, {});
  }

  writeHealth(machine, health) {
    if (health && !this.readPrefs().showEmails) {
      health = stripHealthIdentity(health);
    }
    const mKey = machineStorageKey(machine);
    const prev = readSharedObject(SHARED_HEALTH_KEY, {});
    setShared(SHARED_HEALTH_KEY, { ...prev, [mKey]: health });
  }

  readTokensMap() {
    if (this.checkFixtures) return this.checkFixtures.tokens;
    return readSharedObject(SHARED_TOKENS_KEY, {});
  }

  writeTokens(machine, data) {
    const mKey = machineStorageKey(machine);
    const prev = readSharedObject(SHARED_TOKENS_KEY, {});
    setShared(SHARED_TOKENS_KEY, { ...prev, [mKey]: data });
    this.maybeAlertSpend();
  }

  readLocalLlmMap() {
    if (this.checkFixtures) return this.checkFixtures.localLlm || {};
    return readSharedObject(SHARED_LOCAL_LLM_KEY, {});
  }

  writeLocalLlm(machine, data) {
    const mKey = machineStorageKey(machine);
    const prev = readSharedObject(SHARED_LOCAL_LLM_KEY, {});
    setShared(SHARED_LOCAL_LLM_KEY, { ...prev, [mKey]: data });
  }

  readIncidentsMap() {
    if (this.checkFixtures) return this.checkFixtures.incidents || {};
    return readSharedObject(SHARED_INCIDENTS_KEY, {});
  }

  readBackoffs() {
    if (this.checkFixtures) return this.checkFixtures.backoffs || {};
    return readSharedObject(SHARED_BACKOFF_KEY, {});
  }

  /** Claims one operation without modifying the leases of unrelated operations. */
  claimInflight(key, cx) {
    if (this.closed) return null;
    const now = Date.now();
    const storageKey = SHARED_INFLIGHT_PREFIX + key;
    if ((shared(storageKey)?.untilMs || 0) > now) return null;
    const token = `${COPY_ID}:${++this.leaseSequence}`;
    setShared(storageKey, { token, untilMs: now + INFLIGHT_LEASE_MS });
    if (!this.ownsInflight(key, token)) return null;
    this.heldLeases.set(key, token);
    // Renew the lease while the fetch runs, so a slow fetch can't look
    // abandoned to another copy. A copy that dies mid-fetch still expires
    // within INFLIGHT_LEASE_MS; a hung fetch stops renewing after
    // INFLIGHT_MAX_AGE_MS.
    if (cx && typeof cx.spawn === "function") {
      const started = Date.now();
      const task = cx.spawn(async (cx) => {
        for (;;) {
          await cx.sleep(INFLIGHT_RENEW_MS);
          if (this.closed || Date.now() - started > INFLIGHT_MAX_AGE_MS) return;
          if (!this.ownsInflight(key, token)) return;
          setShared(storageKey, { token, untilMs: Date.now() + INFLIGHT_LEASE_MS });
        }
      });
      if (task && typeof task.cancel === "function") {
        this.cancelLeaseRenewal(key);
        this.heldLeaseTasks.set(key, { token, task });
      }
    }
    return token;
  }

  /**
   * shared() is last-writer-wins, so two copies claiming in the same instant
   * can both read back their own token. Wait a short, randomized moment for
   * the other copy's write to land, then go on only if this copy's token is
   * still the stored one. Called before any helper process is started.
   */
  async confirmInflight(key, token, cx) {
    await cx.sleep(INFLIGHT_SETTLE_MS + Math.floor(Math.random() * INFLIGHT_SETTLE_MS));
    return this.ownsInflight(key, token);
  }

  ownsInflight(key, token) {
    const lease = shared(SHARED_INFLIGHT_PREFIX + key);
    return !this.closed && lease?.token === token && lease.untilMs > Date.now();
  }

  cancelLeaseRenewal(key) {
    const held = this.heldLeaseTasks?.get(key);
    if (!held) return;
    this.heldLeaseTasks.delete(key);
    try { held.task.cancel(); } catch { /* already done */ }
  }

  releaseInflight(key, token) {
    if (this.heldLeases.get(key) === token) this.heldLeases.delete(key);
    // Only this token's renewal: a newer claim of the same key keeps its own.
    if (this.heldLeaseTasks?.get(key)?.token === token) this.cancelLeaseRenewal(key);
    const storageKey = SHARED_INFLIGHT_PREFIX + key;
    if (shared(storageKey)?.token === token) setShared(storageKey, null);
  }

  writeBackoff(key, entry) {
    const prev = readSharedObject(SHARED_BACKOFF_KEY, {});
    const next = { ...prev };
    if (entry) next[key] = entry;
    else delete next[key];
    setShared(SHARED_BACKOFF_KEY, next);
  }

  readErrors() {
    return readSharedObject(SHARED_ERRORS_KEY, {});
  }

  writeError(key, message) {
    const prev = readSharedObject(SHARED_ERRORS_KEY, {});
    const diagnostic = message ? describeProviderError(message) : null;
    if ((prev[key] ?? null) === diagnostic) return;
    const next = { ...prev };
    if (diagnostic) next[key] = diagnostic;
    else delete next[key];
    setShared(SHARED_ERRORS_KEY, next);
  }

  /** Records alertId once (shared across copies, pruned after 7 days). False if already sent. */
  claimAlert(alertId) {
    const alerted = readSharedObject(SHARED_ALERTS_KEY, {});
    if (alerted[alertId]) return false;
    const now = Date.now();
    const pruned = {};
    for (const [k, ts] of Object.entries(alerted)) {
      if (typeof ts === "number" && now - ts < 7 * 86400 * 1000) pruned[k] = ts;
    }
    pruned[alertId] = now;
    setShared(SHARED_ALERTS_KEY, pruned);
    return true;
  }

  /** Toast click target: the side panel when this layout has it, else the floating window. */
  openPanelAction() {
    return usageBlocksIn(layout()).panel
      ? { name: "layout.show", args: { id: PANEL_BLOCK_ID } }
      : { name: "mod.open", args: { name: "ai-usage-monitor" } };
  }

  entryDisplayName(provider, entry) {
    return this.readPrefs().showEmails && entry?.label ? `${provider.shortName} (${entry.label})` : provider.shortName;
  }

  /** Name for alerts that leave this computer (webhooks): no profile label while identities are hidden. */
  externalEntryName(provider, entry) {
    return this.readPrefs().showEmails ? this.entryDisplayName(provider, entry) : provider.shortName;
  }

  maybeAlertLowQuota(entry, prevSnap, nextSnap) {
    const prefs = this.readPrefs();
    const threshold = prefs.alertThreshold;
    if (!threshold || threshold <= 0) return;
    if (!prevSnap || !nextSnap) return;
    const prevRem = clampFraction(prevSnap.lowestRemaining);
    const nextRem = clampFraction(nextSnap.lowestRemaining);

    const tag = quotaAlertTag(prevRem, nextRem, threshold);
    if (!tag || !this.alertWanted(tag === "low" ? "low" : "reset")) return;

    const alertId = `${entry.key}::${tag}::${threshold}::${nextSnap.nextResetMs || "none"}`;
    if (!this.claimAlert(alertId)) return;

    const provider = getProvider(entry.providerId);
    if (!provider) return;
    const name = this.entryDisplayName(provider, entry);
    const pct = Math.round(nextRem * 100);
    if (tag === "low") {
      const resetIn =
        nextSnap.nextResetMs && nextSnap.nextResetMs > Date.now()
          ? `Resets in ${formatDuration(nextSnap.nextResetMs - Date.now())}.`
          : "";
      const suggestion = prefs.switchHints
        ? findSwitchSuggestion(this.allLiveItems(this.targetMachines(), this.readSnapshots()), threshold)
        : null;
      const alt = suggestion?.alternatives?.[0];
      const altArgs = alt ? this.launchArgs(alt.provider, alt.entry) : null;
      const extName = this.externalEntryName(provider, entry);
      if (altArgs) {
        const altName = this.entryDisplayName(alt.provider, alt.entry);
        const altPct = Math.round(clampFraction(alt.snap.lowestRemaining) * 100);
        this.deliverAlert("low", {
          title: `${name} is at ${pct}%`,
          body: `${resetIn} Open AI Usage to review ${altName} (${altPct}% left).`.trim(),
          level: "warning",
          action: this.openPanelAction(),
          sound: "blocked",
          external: {
            title: `${extName} is at ${pct}%`,
            body: `${resetIn} ${this.externalEntryName(alt.provider, alt.entry)} has ${altPct}% left.`.trim(),
          },
        });
      } else {
        this.deliverAlert("low", {
          title: `${name} is at ${pct}%`,
          body: resetIn || "Running low.",
          level: "warning",
          action: this.openPanelAction(),
          sound: "blocked",
          external: { title: `${extName} is at ${pct}%`, body: resetIn || "Running low." },
        });
      }
    } else {
      this.deliverAlert("reset", {
        title: `${name} has reset: ${pct}% available`,
        body: "Quota is back.",
        level: "success",
        action: this.openPanelAction(),
        sound: "done",
        external: { title: `${this.externalEntryName(provider, entry)} has reset: ${pct}% available`, body: "Quota is back." },
      });
    }
  }

  /** Toast once per provider incident (major/critical only; minor ones stay as badges). */
  maybeAlertIncidents(prev, next) {
    if (!this.alertWanted("incident")) return;
    for (const [pid, inc] of Object.entries(next || {})) {
      const ind = inc?.indicator;
      if (!isMajorIncident(inc)) continue;
      if (prev?.[pid]?.indicator === ind) continue;
      const provider = getProvider(pid);
      if (!provider) continue;
      if (!this.claimAlert(`incident::${pid}::${ind}::${inc.description || ""}`)) continue;
      this.deliverAlert("incident", {
        title: `${provider.name || provider.shortName}: ${ind === "critical" ? "outage" : "major incident"}`,
        body: inc.description || "Upstream status page reports a problem.",
        level: "error",
        action: this.openPanelAction(),
      });
    }
  }

  /** Fires once-per-day / once-per-tab alerts when API-equivalent spend crosses user caps. */
  maybeAlertSpend() {
    if (checking()) return;
    const prefs = this.readPrefs();
    if (!prefs.dailySpendAlertUsd && !prefs.sessionSpendAlertUsd) return;
    if (!this.alertWanted("spend")) return;
    const allMachines = [null, ...this.availableMachines()];
    const localTokens = this.aggregateLocalTokens(allMachines);
    const spendMap = this.readAgentSpend();
    const sessions = this.listAgents().map((a) => ({
      address: a.address,
      name: (a.providerId && getProvider(a.providerId)?.shortName) || a.programName || "Agent tab",
      costUsd: spendMap[a.address]?.costUsd || 0,
    }));
    const d = new Date();
    const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const alerts = evaluateSpendAlerts({
      todayUsd: localTokens?.today?.costUsd || 0,
      dailyCapUsd: prefs.dailySpendAlertUsd,
      dateKey,
      sessions,
      sessionCapUsd: prefs.sessionSpendAlertUsd,
    });
    for (const a of alerts) {
      if (!this.claimAlert(a.id)) continue;
      this.deliverAlert("spend", {
        title: a.title,
        body: a.body,
        level: "warning",
        action: this.openPanelAction(),
        sound: "blocked",
      });
    }
  }

  /** True when this kind of alert is on and at least one way of telling the person is. */
  alertWanted(event) {
    const prefs = this.readPrefs();
    if (prefs[ALERT_EVENT_PREFS[event]] === false) return false;
    const webhookReady = prefs.alertWebhook && Boolean(this.readWebhookConfig());
    return prefs.alertToast || prefs.alertSystem || prefs.alertSound || webhookReady;
  }

  /**
   * Tells the person about `event` in every way they have on: a Herdr toast,
   * a system notification on this computer, an optional webhook, and a sound. Best-effort.
   */
  deliverAlert(event, { title, body = "", level = "info", action = null, sound = null, external = null }) {
    if (checking() || !this.alertWanted(event)) return;
    const prefs = this.readPrefs();
    if (sound && prefs.alertSound) {
      try {
        playSound(sound);
      } catch {
        // Sound playback is optional.
      }
    }
    if (prefs.alertToast) {
      try {
        notify({ title, body, level, ...(action ? { action } : {}) });
      } catch {
        // Notifications are best-effort.
      }
    }
    if (prefs.alertSystem) this.systemNotify(title, body);
    if (prefs.alertWebhook && this.readWebhookConfig()) {
      // Webhooks leave this computer: send the identity-free wording when there is one.
      const out = prefs.showEmails ? external || { title, body } : external || {
        title: "AI Usage Monitor",
        body: { incident: "A provider reported a service incident.", limit: "An agent reached its usage limit.",
          resumed: "An agent resumed.", spend: "A usage budget threshold was reached." }[event] || "Usage status changed.",
      };
      const configPath = this.accountsFilePath();
      if (configPath) {
        sendWebhookAlert({ exec, configPath, event, title: out.title, body: out.body || "", level }).catch(() => {});
      }
    }
  }

  testWebhook(cx) {
    const webhook = this.readWebhookConfig();
    if (!webhook) {
      this.webhookStatusMsg = `Add a "webhook" block to ${ACCOUNTS_FILENAME} first.`;
      cx.notify();
      return;
    }
    this.webhookStatusMsg = "Sending test alert…";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await sendWebhookAlert({
          exec,
          configPath: this.accountsFilePath(),
          event: "test",
          title: "AI Usage Monitor test alert",
          body: "Webhook delivery is working.",
          level: "info",
        });
        this.webhookStatusMsg = res.ok
          ? `Sent via ${res.format || "webhook"} (HTTP ${res.status || 200}).`
          : `Failed: ${res.error || "check webhook URL"}`;
      } catch {
        this.webhookStatusMsg = "Webhook test failed.";
      }
      cx.notify();
    });
  }

  /**
   * A system notification on this computer: Notification Center on macOS
   * (through osascript), notify-send on Linux. Title and body go in as
   * arguments, never as script text.
   */
  systemNotify(title, body) {
    // "--" ends option parsing, so a title starting with "-e" can't add a script line.
    const clean = (s) => String(s || "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
    title = clean(title);
    body = clean(body);
    const tryOrder = this.systemNotifier ? [this.systemNotifier] : ["osascript", "notify-send"];
    (async () => {
      for (const cmd of tryOrder) {
        const args =
          cmd === "osascript"
            ? ["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv)", "-e", "end run", "--", title, body]
            : ["--app-name=AI Usage Monitor", "--", title, body];
        try {
          const res = await exec(cmd, args, { timeout: 10000 });
          if (res.code === 0) {
            this.systemNotifier = cmd;
            return;
          }
        } catch {
          // Not on this system: try the next one.
        }
      }
    })();
  }

  // ---------------------------------------------------------------------------
  // Agent tabs: per-tab spend, usage-limit detection and resuming
  // ---------------------------------------------------------------------------

  /** Every agent terminal Herdr knows, with its machine and provider. */
  listAgents() {
    if (this.checkFixtures) return this.checkFixtures.agents || [];
    let list = [];
    let machineOf = new Map();
    try {
      list = agents() || [];
      machineOf = new Map((spaces() || []).map((sp) => [sp.id, sp.machine || null]));
    } catch {
      return [];
    }
    return list
      .filter((a) => a?.address)
      .map((a) => ({
        address: a.address,
        status: a.status,
        seq: a.seq,
        space: a.space || null,
        tab: a.tab,
        where: [a.space_name, a.pane_name || a.tab_name].filter(Boolean).join(" / "),
        title: a.title,
        machine: machineOf.has(a.space)
          ? machineOf.get(a.space)
          : a.address.includes("/")
            ? a.address.split("/")[0]
            : null,
        providerId:
          matchProviderFromText(a.app) ||
          matchProviderFromText(a.program?.key) ||
          matchProviderFromText(a.program?.name),
        programName: a.program?.name || a.app || "Agent",
        kind: spendKind(a),
      }));
  }

  readAgentSpend() {
    if (this.checkFixtures) return this.checkFixtures.agentSpend || {};
    return readSharedObject(SHARED_AGENT_SPEND_KEY, {});
  }

  readLimits() {
    if (this.checkFixtures) return this.checkFixtures.limits || {};
    if (!this.readPrefs().inspectAgentScreens) return {};
    const raw = readSharedObject(SHARED_LIMITS_KEY, {});
    return raw.limited && typeof raw.limited === "object" ? raw.limited : {};
  }

  /**
   * Tokens and API-equivalent cost of the session each agent tab is on, read
   * from that session's log on its machine (when token stats are allowed there).
   */
  async refreshAgentSpend(cx) {
    if (this.loadingAgentSpend) return;
    const all = this.listAgents().filter((a) => a.kind);
    const byMachine = new Map();
    for (const a of all) {
      if (!this.logsAllowed(a.machine)) continue;
      const k = a.machine || "";
      if (!byMachine.has(k)) byMachine.set(k, []);
      byMachine.get(k).push(a);
    }
    const live = new Set(all.map((a) => a.address));
    const prev = readSharedObject(SHARED_AGENT_SPEND_KEY, {});
    const next = {};
    for (const [addr, v] of Object.entries(prev)) {
      if (live.has(addr) && this.logsAllowed(v.machine ?? null)) next[addr] = v;
    }
    if (!byMachine.size) {
      if (Object.keys(next).length !== Object.keys(prev).length) setShared(SHARED_AGENT_SPEND_KEY, next);
      return;
    }
    const revision = shared(SHARED_LOG_REVISION);
    const spendLease = this.claimInflight("agent-spend", cx);
    if (!spendLease) return; // Another copy is reading per-tab spend right now.
    this.loadingAgentSpend = true;
    try {
      if (!(await this.confirmInflight("agent-spend", spendLease, cx))) return;
      const accounts = this.readCustomAccounts();
      for (const [mKey, list] of byMachine) {
        const machine = mKey || null;
        const req = [];
        const addrByKey = new Map();
        for (const a of list) {
          try {
            const res = await hc(["get", a.address, "--json"]);
            const fg = res.code === 0 ? JSON.parse(res.stdout || "{}").foreground : null;
            if (fg?.pid) {
              const key = String(req.length);
              addrByKey.set(key, a.address);
              req.push({ key, kind: a.kind, pid: fg.pid });
            }
          } catch {
            // The terminal went away, or hc can't describe it: skip it.
          }
        }
        if (!this.ownsInflight("agent-spend", spendLease) || revision !== shared(SHARED_LOG_REVISION)) return;
        if (!req.length || !this.logsAllowed(machine)) continue;
        const dirsFor = (pid) =>
          accounts
            .filter((acc) => acc.provider === pid && acc.configDir && (acc.machine === "*" || (acc.machine || null) === machine))
            .map((acc) => acc.configDir);
        try {
          const { byKey } = await fetchAgentSpend({
            exec,
            machine,
            agents: req,
            claudeDirs: dirsFor("claude"),
            codexDirs: dirsFor("codex"),
            prices: this.livePrices(),
          });
          for (const r of req) {
            const addr = addrByKey.get(r.key);
            if (byKey[r.key]) next[addr] = { ...byKey[r.key], machine, at: Date.now() };
            else delete next[addr];
          }
        } catch {
          // Optional: keep the last readings for this machine.
        }
      }
      if (this.ownsInflight("agent-spend", spendLease) && revision === shared(SHARED_LOG_REVISION)) {
        // Apply only what this run changed, on top of the current map, so
        // entries another copy wrote meanwhile aren't lost.
        const merged = { ...readSharedObject(SHARED_AGENT_SPEND_KEY, {}) };
        for (const addr of Object.keys(prev)) if (!(addr in next)) delete merged[addr];
        for (const [addr, v] of Object.entries(next)) if (prev[addr] !== v) merged[addr] = v;
        setShared(SHARED_AGENT_SPEND_KEY, merged);
        this.maybeAlertSpend();
      }
    } finally {
      this.releaseInflight("agent-spend", spendLease);
      this.loadingAgentSpend = false;
      cx.notify();
    }
  }

  /** The provider's next reset on `machine` from its latest usage reading, if known. */
  providerResetAt(providerId, machine) {
    const now = Date.now();
    const times = this.allLiveItems([machine], this.readSnapshots())
      .filter((x) => x.provider.id === providerId && x.snap.nextResetMs > now)
      .map((x) => x.snap.nextResetMs);
    return times.length ? Math.min(...times) : null;
  }

  /** True when a reading taken after `since` shows quota left for the provider on `machine`. */
  quotaBack(providerId, machine, since) {
    return this.allLiveItems([machine], this.readSnapshots()).some(
      (x) =>
        x.provider.id === providerId &&
        (x.snap.fetchedAt || 0) > since &&
        clampFraction(x.snap.lowestRemaining) > 0.02,
    );
  }

  /**
   * Looks at each agent that stopped since the last look for a usage-limit
   * message at the bottom of its screen, alerts once, and resumes the ones
   * marked for it after their limit resets. One copy does it per tick.
   */
  async scanAgents(cx) {
    if (this.scanningAgents) return;
    if (!this.readPrefs().inspectAgentScreens || !this.claimCommand("agent-scan", AGENT_SCAN_MS - 1000)) return;
    // The tick claim is short; a scan of many agents can outlast it. The lease is
    // held for the whole scan so two copies never both send "continue".
    const scanLease = this.claimInflight("agent-scan", cx);
    if (!scanLease) return;
    const revision = shared(SHARED_CACHE_REVISION);
    const screenRevision = shared(SHARED_SCREEN_REVISION);
    const stillAllowed = () => this.readPrefs().inspectAgentScreens &&
      this.ownsInflight("agent-scan", scanLease) &&
      revision === shared(SHARED_CACHE_REVISION) && screenRevision === shared(SHARED_SCREEN_REVISION);
    this.scanningAgents = true;
    try {
      if (!(await this.confirmInflight("agent-scan", scanLease, cx))) return;
      const list = this.listAgents();
      const byAddr = new Map(list.map((a) => [a.address, a]));
      const state = readSharedObject(SHARED_LIMITS_KEY, {});
      const checked = { ...(state.checked || {}) };
      const limited = { ...(state.limited || {}) };
      const now = Date.now();
      let changed = false;

      for (const addr of Object.keys(checked)) if (!byAddr.has(addr)) delete checked[addr];
      for (const addr of Object.keys(limited)) {
        if (!byAddr.has(addr)) {
          delete limited[addr];
          changed = true;
        }
      }

      for (const a of list) {
        if (a.status === "working") {
          if (limited[a.address]) {
            delete limited[a.address]; // moving again (resumed, by us or the person)
            changed = true;
          }
          checked[a.address] = a.seq;
          continue;
        }
        if (checked[a.address] === a.seq) continue;
        let screen = "";
        if (!stillAllowed()) return;
        try {
          const res = await hc(["read", a.address]);
          if (res.code !== 0) continue;
          screen = res.stdout;
        } catch {
          continue;
        }
        if (!stillAllowed()) return;
        checked[a.address] = a.seq;
        changed = true;
        const notice = parseLimitNotice(screen, now);
        const prev = limited[a.address];
        if (!notice) {
          if (prev && !prev.resumedAt) delete limited[a.address];
          continue;
        }
        const providerId = a.providerId;
        const resetAt = notice.resetAt || (providerId ? this.providerResetAt(providerId, a.machine) : null);
        limited[a.address] = {
          providerId,
          machine: a.machine,
          name: providerId ? getProvider(providerId)?.shortName || a.programName : a.programName,
          resetAt,
          seq: a.seq,
          detectedAt: now,
          armed: false,
          tries: 0,
        };
        if (this.claimAlert(`limit::${a.address}::${resetAt || a.seq}`)) {
          const L = limited[a.address];
          const when = resetAt ? ` Resets ${formatResetClock(resetAt, now)}.` : "";
          this.deliverAlert("limit", {
            title: `${L.name} hit its usage limit`,
            body: `${when} Open AI Usage to review the tab.`.trim(),
            level: "warning",
            action: this.openPanelAction(),
            sound: "blocked",
          });
        }
      }

      for (const [addr, L] of Object.entries(limited)) {
        if (!L.armed || L.resumedAt) continue;
        const a = byAddr.get(addr);
        if (!a || a.status === "working" || a.status === "blocked") continue;
        const ready = L.resetAt
          ? now >= L.resetAt + RESUME_GRACE_MS
          : L.providerId && this.quotaBack(L.providerId, L.machine, L.detectedAt);
        if (!ready || now - (L.lastTryAt || 0) < 5 * 60000) continue;
        if ((L.tries || 0) >= RESUME_MAX_TRIES) {
          limited[addr] = { ...L, armed: false, failed: true };
          changed = true;
          continue;
        }
        if (!stillAllowed()) return;
        const current = this.readLimits()[addr];
        const agent = this.listAgents().find((candidate) => candidate.address === addr);
        if (!current?.armed || current.seq !== L.seq || !agent || agent.seq !== L.seq ||
            agent.status !== a.status || agent.machine !== L.machine) continue;
        const ok = await this.sendResume(addr);
        limited[addr] = { ...L, tries: (L.tries || 0) + 1, lastTryAt: now, ...(ok ? { resumedAt: now } : {}) };
        changed = true;
        if (ok) {
          this.deliverAlert("resumed", {
            title: `Resumed ${L.name}`,
            body: `Its limit reset, so "${RESUME_TEXT}" was sent.`,
            level: "success",
            action: { name: "agent.focus", args: { terminal: addr } },
            sound: "done",
          });
        }
      }

      if (stillAllowed() && (changed || JSON.stringify(checked) !== JSON.stringify(state.checked || {}))) {
        const latest = this.readLimits();
        for (const [addr, previous] of Object.entries(state.limited || {})) {
          if (!latest[addr]) delete limited[addr];
          else if (limited[addr] && latest[addr].armed !== previous.armed) {
            limited[addr] = { ...limited[addr], armed: latest[addr].armed };
          }
        }
        setShared(SHARED_LIMITS_KEY, { checked, limited });
        cx.notify();
      }
    } finally {
      this.releaseInflight("agent-scan", scanLease);
      this.scanningAgents = false;
    }
  }

  /** Sends `/compact` to an idle Claude Code tab when the user clicks the button. */
  sendCompact(address, cx) {
    cx.spawn(async (cx) => {
      const agent = this.listAgents().find((candidate) => candidate.address === address);
      if (!agent || agent.kind !== "claude" || agent.status === "working" || agent.status === "blocked") return;
      try {
        await hc(["send", address, "/compact"]);
      } catch {
        // Tab closed or busy.
      }
      cx.notify();
    });
  }

  /** Types the resume message into an agent tab (hc waits out a half-typed draft). */
  async sendResume(address) {
    try {
      const res = await hc(["send", address, RESUME_TEXT]);
      return res.code === 0;
    } catch {
      return false;
    }
  }

  updateLimit(address, patch) {
    const state = readSharedObject(SHARED_LIMITS_KEY, {});
    const limited = { ...(state.limited || {}) };
    if (!limited[address]) return;
    if (patch === null) delete limited[address];
    else limited[address] = { ...limited[address], ...patch };
    setShared(SHARED_LIMITS_KEY, { ...state, limited });
  }

  /** "Resume at reset" on a rate-limited agent's row. */
  setResumeArmed(address, armed, cx) {
    this.updateLimit(address, { armed, failed: false, tries: 0 });
    cx.notify();
  }

  resumeNow(address, cx) {
    cx.spawn(async (cx) => {
      const limit = this.readLimits()[address];
      const agent = this.listAgents().find((candidate) => candidate.address === address);
      if (!limit || !agent || agent.seq !== limit.seq || agent.machine !== limit.machine ||
          agent.status === "working" || agent.status === "blocked") return;
      const ok = await this.sendResume(address);
      this.updateLimit(address, ok ? { resumedAt: Date.now(), armed: false } : { failed: true });
      cx.notify();
    });
  }

  dismissLimit(address, cx) {
    this.updateLimit(address, null);
    cx.notify();
  }

  /** Switch suggestions the person dismissed: account key → the reset it was dismissed at. */
  readSwitchDismissed() {
    if (this.checkFixtures) return {};
    return readSharedObject(SHARED_SWITCH_DISMISS_KEY, {});
  }

  /** Hides the switch suggestion for this account until its quota resets. */
  dismissSwitch(lowItem, cx) {
    const keys = new Set(this.allLiveItems(this.targetMachines(), this.readSnapshots()).map((x) => x.entry.key));
    const next = {};
    for (const [k, v] of Object.entries(this.readSwitchDismissed())) if (keys.has(k)) next[k] = v;
    next[lowItem.entry.key] = switchDismissToken(lowItem);
    setShared(SHARED_SWITCH_DISMISS_KEY, next);
    cx.notify();
  }

  /** Optional Herdr window title indicator. Only set on change. */
  syncWindowTitle() {
    if (checking()) return;
    const prefs = this.readPrefs();
    const enabled = prefs.windowTitleMode !== "off";
    const groups = enabled ? this.barProviderGroups(this.activeSpaceMachine(), this.readSnapshots()) : [];
    const visible = enabled ? new Set(this.visibleProviders().map((p) => p.id)) : null;
    const majorIncident = enabled
      ? Object.entries(this.readIncidentsMap()).some(
          ([pid, inc]) => visible.has(pid) && isMajorIncident(inc),
        )
      : false;

    const title = windowTitleText({
      mode: prefs.windowTitleMode,
      threshold: prefs.alertThreshold,
      groups,
      majorIncident,
    });
    if (title !== this.lastWindowTitle) {
      this.lastWindowTitle = title;
      try {
        setWindowTitle(title);
      } catch {
        // Ignore older hosts without setWindowTitle.
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Machine, Account, Space & Active Agent Scope Resolution
  // ---------------------------------------------------------------------------

  availableMachines() {
    const names = [];
    for (const m of machines()) {
      if (m.name && !names.includes(m.name)) names.push(m.name);
    }
    for (const s of spaces()) {
      if (s.machine && !names.includes(s.machine)) names.push(s.machine);
    }
    for (const a of this.readCustomAccounts()) {
      if (a.machine && a.machine !== "*" && !names.includes(a.machine)) {
        names.push(a.machine);
      }
    }
    return names;
  }

  machineMode() {
    if (this.isBarMode() || this.isSidebarMode()) return "auto";
    if (this.localMachineOverride) return this.localMachineOverride;
    return this.readPrefs().machineMode || "auto";
  }

  activeSpaceMachine() {
    const activeSpace = spaces().find((s) => s.active);
    if (activeSpace) return activeSpace.machine ?? null;
    return null;
  }

  activeSpaceProjectName() {
    if (this.checkFixtures) return this.checkFixtures.activeSpaceProject || null;
    try {
      const activeSpace = (spaces() || []).find((s) => s.active);
      const folder = (activeSpace?.folder || "").replace(/\/+$/, "");
      if (!folder) return null;
      const h = (home() || "").replace(/\/+$/, "");
      if (h && folder === h) return "~";
      return folder.split("/").pop() || null;
    } catch {
      return null;
    }
  }

  targetMachines() {
    if (this.isBarMode() || this.isSidebarMode()) {
      return [this.activeSpaceMachine()];
    }
    const mode = this.machineMode();
    if (mode === "all") return [null, ...this.availableMachines()];
    if (mode === "local") return [null];
    if (mode && mode !== "auto") return [mode];
    const active = this.activeSpaceMachine();
    if (active !== null) return [active];
    const activeSpace = spaces().find((s) => s.active);
    if (activeSpace) return [null];
    const remotes = this.availableMachines();
    return remotes.length === 1 ? [remotes[0]] : [null];
  }

  scopeKey() {
    return this.targetMachines()
      .map((m) => m || "local")
      .join(",");
  }

  machineLabel(machinesList) {
    const mode = this.machineMode();
    if (mode === "all") return `all (${machinesList.length})`;
    const host = machineName(machinesList[0]);
    return mode === "auto" ? `auto · ${host}` : host;
  }

  cycleMachine(cx) {
    const remotes = this.availableMachines();
    const modes = remotes.length > 0 ? ["auto", "all", "local", ...remotes] : ["auto", "local"];
    const currentIdx = modes.indexOf(this.machineMode());
    const nextMode = modes[(currentIdx + 1) % modes.length];
    this.localMachineOverride = null;
    this.updatePrefs({ machineMode: nextMode });
    this.lastScopeKey = this.scopeKey();
    this.refreshAll(cx, false);
    cx.notify();
  }

  entriesForProvider(providerId, machinesList = this.targetMachines()) {
    return resolveProviderEntries(providerId, machinesList, this.readCustomAccountsState().allAccounts);
  }

  allLiveItems(machinesList, snapshots) {
    const items = [];
    for (const provider of this.visibleProviders()) {
      const entries = this.entriesForProvider(provider.id, machinesList);
      for (const entry of entries) {
        const snap = snapshots[entry.key];
        if (snap) items.push({ provider, entry, snap });
      }
    }
    return items;
  }

  summarizeSnapshots(snaps) {
    return summarizeMulti(snaps, "min");
  }

  runningAgentsByProvider() {
    if (this.checkFixtures) return this.checkFixtures.runningAgents || {};
    const counts = {};
    try {
      const list = agents() || [];
      for (const a of list) {
        if (a?.status !== "working") continue;
        const pid =
          matchProviderFromText(a.app) ||
          matchProviderFromText(a.program?.key) ||
          matchProviderFromText(a.program?.name) ||
          matchProviderFromText(a.title);
        if (pid) counts[pid] = (counts[pid] || 0) + 1;
      }
    } catch {
      // Safe fallback when agents() is unavailable.
    }
    return counts;
  }

  activeAgentProviderId() {
    try {
      const focus = focused();
      const allPanes = panes() || [];
      const focusedPane =
        (focus?.pane && allPanes.find((p) => p.pane === focus.pane)) ||
        allPanes.find((p) => p.focused);
      const candidates = [];
      if (focusedPane) candidates.push(focusedPane);
      if (focus?.tab) {
        for (const p of allPanes) {
          if (p.tab === focus.tab && p !== focusedPane && p.program?.agent) {
            candidates.push(p);
          }
        }
      }
      for (const pane of candidates) {
        const match =
          matchProviderFromText(pane.app) ||
          matchProviderFromText(pane.program?.key) ||
          matchProviderFromText(pane.program?.name) ||
          matchProviderFromText(pane.title);
        if (match) return match;
      }
    } catch {
      // Safe fallback during check or missing state.
    }
    return null;
  }

  launchAccount(provider, entry, preferredSpaceId = null) {
    const args = this.launchArgs(provider, entry, preferredSpaceId);
    if (!args) return;
    try {
      run("tab.new", args);
    } catch {
      // Layout unavailable or space closed.
    }
  }

  /** tab.new arguments that start this account's CLI with its profile env, or null. */
  launchArgs(provider, entry, preferredSpaceId = null) {
    if (!this.checkFixtures) {
      entry = this.currentAccountEntry(entry);
      if (!entry) return null;
    }
    const argv = buildLaunchArgv(provider, entry);
    if (!argv) return null;
    const allSpaces = spaces() || [];
    const preferredSpace = preferredSpaceId ? allSpaces.find((s) => s.id === preferredSpaceId) : null;
    const activeSpace = allSpaces.find((s) => s.active);
    let targetSpace =
      preferredSpace && (preferredSpace.machine ?? null) === (entry.machine ?? null)
        ? preferredSpace
        : activeSpace;
    if (!targetSpace || entry.machine !== (targetSpace.machine ?? null)) {
      targetSpace = allSpaces.find((s) => (s.machine ?? null) === (entry.machine ?? null));
    }
    if (!targetSpace?.id) return null;
    const args = { name: this.entryDisplayName(provider, entry), argv };
    if (targetSpace?.id) args.space = targetSpace.id;
    return args;
  }

  barProviderGroups(machine, snapshots) {
    const barWindow = this.readPrefs().barWindow;
    const groups = [];
    for (const p of this.visibleProviders()) {
      const entries = this.entriesForProvider(p.id, [machine]);
      const live = [];
      for (const entry of entries) {
        const snap = snapshots[entry.key];
        if (snap) live.push({ entry, snap });
      }
      if (live.length > 0) {
        groups.push({
          provider: p,
          live,
          summary: summarizeMulti(
            live.map((x) => x.snap),
            barWindow,
          ),
        });
      }
    }
    return groups;
  }

  selectMinimalBarGroup(groups, activeId) {
    if (!groups.length) return null;
    const active = activeId ? groups.find((g) => g.provider.id === activeId) : null;
    if (active) return active;
    return [...groups].sort((a, b) => a.summary.maxFrac - b.summary.maxFrac)[0];
  }

  /** Context fill & cache warmth for whichever agent tab is currently focused, or null. */
  focusedAgentContext() {
    const prefs = this.readPrefs();
    if (!prefs.barAgentPill) return null;
    const list = this.listAgents();
    if (!list.length) return null;
    const spendMap = this.readAgentSpend();
    let agent = null;
    if (this.checkFixtures) {
      agent = list[0];
    } else {
      try {
        const focus = focused();
        if (focus?.terminal) {
          agent = list.find((a) => a.address === focus.terminal) || null;
        }
        if (!agent && focus?.tab) {
          agent = list.find((a) => a.tab === focus.tab && spendMap[a.address]?.contextWindow > 0) || null;
        }
      } catch {
        return null;
      }
    }
    if (!agent) return null;
    const spend = spendMap[agent.address];
    if (!spend) return null;
    const ctx = formatContextFill(spend.contextTokens, spend.contextWindow);
    if (!ctx) return null;
    const cache = spend.cacheTtlMs && spend.cacheAt ? formatCacheWarmth(spend.cacheAt, spend.cacheTtlMs, this.now) : null;
    return { agent, spend, ctx, cache };
  }

  desiredBarWidth(groups) {
    if (!groups.length) return 0;
    const prefs = this.readPrefs();
    const threshold = prefs.alertThreshold;
    const density = prefs.barDensity;
    const activeId = this.activeAgentProviderId();

    const shown =
      density === "minimal"
        ? [this.selectMinimalBarGroup(groups, activeId)].filter(Boolean)
        : groups;

    const historyMap = this.readHistory();
    let total = 22;
    const focusCtx = this.focusedAgentContext();
    if (focusCtx) {
      total += focusCtx.cache ? 114 : 78;
    }
    for (const g of shown) {
      const hasReset = Boolean(g.summary.soonestReset && g.summary.soonestReset > this.now);
      const showInlineReset =
        Boolean(groupDepletionForecast(g.live, historyMap, this.now)) ||
        (hasReset && (density === "detailed" || (threshold > 0 && g.summary.maxFrac <= threshold)));
      const isMulti = g.live.length > 1;
      const isActive = g.provider.id === activeId;
      total += showInlineReset ? 136 : isMulti ? 94 : 76;
      if (isActive && density !== "minimal") total += 10;
    }
    total += (shown.length - 1) * 10;
    return Math.min(720, Math.max(96, total));
  }

  desiredSidebarHeight(providerCount, hasHighCtx) {
    if (providerCount <= 0) return hasHighCtx ? 68 : 38;
    return 14 + providerCount * 37 + (hasHighCtx ? 32 : 0);
  }

  syncSidebarLayout() {
    if (checking() || !this.isSidebarMode()) return;
    const node = findLayoutNode(layout(), "ai-usage-sidebar");
    if (!node) return;

    const machine = this.activeSpaceMachine();
    const snapshots = this.readSnapshots();
    const groups = this.barProviderGroups(machine, snapshots);
    const spend = this.readAgentSpend();
    let hasHighCtx = false;
    for (const a of this.listAgents()) {
      const s = spend[a.address];
      const ctx = s ? formatContextFill(s.contextTokens, s.contextWindow) : null;
      if (ctx && ctx.pct >= 75) {
        hasHighCtx = true;
        break;
      }
    }
    const height = this.desiredSidebarHeight(groups.length, hasHighCtx);
    const minPx = typeof node.min === "number" ? node.min : 48;
    const maxPx = typeof node.max === "number" ? node.max : 320;
    const clamped = Math.min(maxPx, Math.max(minPx, height));
    if (node.size?.px !== clamped && this.lastSidebarHeight !== clamped) {
      this.lastSidebarHeight = clamped;
      run("layout.resize", { id: "ai-usage-sidebar", px: clamped });
    }
  }

  syncBarLayout() {
    if (checking()) return;
    if (this.isSidebarMode()) {
      this.syncSidebarLayout();
      return;
    }
    if (!this.isBarMode()) return;
    const barNode = findLayoutNode(layout(), "ai-usage-bar");
    if (!barNode) return;

    const machine = this.activeSpaceMachine();
    const snapshots = this.readSnapshots();
    const groups = this.barProviderGroups(machine, snapshots);
    const width = this.desiredBarWidth(groups);

    if (width === 0) {
      if (!barNode.hidden && this.lastBarHidden !== true) {
        this.lastBarHidden = true;
        this.lastBarWidth = 0;
        run("layout.hide", { id: "ai-usage-bar" });
      }
      return;
    }

    if (barNode.hidden || this.lastBarHidden === true) {
      this.lastBarHidden = false;
      run("layout.show", { id: "ai-usage-bar" });
    }
    const currentPx = barNode.size?.px;
    if (currentPx !== width && this.lastBarWidth !== width) {
      this.lastBarWidth = width;
      run("layout.resize", { id: "ai-usage-bar", px: width });
    }
  }

  // ---------------------------------------------------------------------------
  // Refresh / Fetch Orchestration (with 429 Backoff & Statuspage Incidents)
  // ---------------------------------------------------------------------------

  selectTab(id, cx) {
    if (this.selectedId === id && !this.showSettings) return;
    this.selectedId = id;
    this.showSettings = false;
    this.updatePrefs({ selectedId: id });
    if (id === "all") {
      this.refreshAll(cx, false);
    } else {
      this.refreshProvider(id, cx, false);
    }
    cx.notify();
  }

  cycleRefreshInterval(cx) {
    const curr = this.readPrefs().refreshIntervalMin;
    const idx = REFRESH_INTERVALS_MIN.indexOf(curr);
    const next = REFRESH_INTERVALS_MIN[(idx + 1) % REFRESH_INTERVALS_MIN.length];
    this.updatePrefs({ refreshIntervalMin: next, autoRefresh: next > 0 });
    cx.notify();
  }

  refreshAll(cx, force = false) {
    const machinesList = this.targetMachines();
    const held = force ? [] : null;
    for (const p of this.visibleProviders()) {
      if (!p.implemented) continue;
      this.refreshProvider(p.id, cx, force, machinesList, held);
    }
    if (held) this.reportHeldBackoffs(held);
    for (const m of machinesList) {
      this.refreshHealth(cx, force, m);
      this.refreshLocalTokens(cx, force, m);
      this.refreshLocalLlm(cx, force, m);
    }
    this.refreshIncidents(cx, force);
    this.refreshPrices(cx);
  }

  refreshProvider(id, cx, force = true, machinesList = this.targetMachines(), held = null) {
    const provider = getProvider(id);
    if (!provider || !provider.implemented) return;
    const report = force && !held;
    if (force && !held) held = [];
    const snaps = this.readSnapshots();
    const backoffs = this.readBackoffs();
    const entries = this.entriesForProvider(id, machinesList);
    const now = Date.now();
    const pollMs = this.pollIntervalMs();

    for (const entry of entries) {
      if (this.loading[entry.key]) continue;
      const bo = backoffs[entry.key];
      if (bo && bo.untilMs > now) {
        // A manual refresh gets one early try during our own step backoff;
        // a server's Retry-After, or a try already spent, holds.
        if (force && manualRetryAllowed(bo, now)) this.refreshEntry(entry, cx, force, true);
        else if (force) held.push({ entry, untilMs: bo.untilMs });
        continue;
      }
      const snap = snaps[entry.key];
      const last = Math.max(this.lastPollAt[entry.key] || 0, snap?.fetchedAt || 0);
      const polledRecently = last > 0 && now - last < pollMs;
      if (force || !polledRecently) {
        this.refreshEntry(entry, cx, force);
      }
    }
    if (report) this.reportHeldBackoffs(held);
  }

  /** Says why a manual refresh left some accounts alone, instead of doing nothing. */
  reportHeldBackoffs(held) {
    if (!held.length || checking()) return;
    const soonest = Math.min(...held.map((h) => h.untilMs));
    const names = [...new Set(held.map((h) => getProvider(h.entry.providerId)?.shortName || h.entry.providerId))];
    notify({
      title: "Still rate-limited",
      body: `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` +${names.length - 3}` : ""}: retrying early would extend the limit. Next try in ${formatDuration(soonest - Date.now())}.`,
      level: "info",
    });
  }

  currentAccountEntry(entry) {
    if (!this.accountsReady || shared(ACCOUNTS_SAVE_KEY) !== this.accountsSaveSeen) return null;
    return this.entriesForProvider(entry.providerId, [entry.machine]).find((candidate) => candidate.key === entry.key) || null;
  }

  refreshEntry(entry, cx, force = false, probe = false) {
    entry = this.currentAccountEntry(entry);
    if (!entry) return;
    const provider = getProvider(entry.providerId);
    if (!provider || !provider.implemented || this.loading[entry.key]) return;
    const bo = this.readBackoffs()[entry.key];
    const backedOff = Boolean(bo && bo.untilMs > Date.now());
    if (backedOff && !(probe && manualRetryAllowed(bo, Date.now()))) return;
    const lease = this.claimInflight(entry.key, cx);
    if (!lease) return; // Another copy is already fetching this profile.
    // Spend the one early try now, so other copies don't make a second one.
    if (backedOff) this.writeBackoff(entry.key, { ...bo, probed: true });

    this.loading[entry.key] = true;
    this.lastPollAt[entry.key] = Date.now();
    this.writeError(entry.key, null);
    cx.notify();

    const revision = shared(SHARED_CACHE_REVISION);
    const saved = this.accountsSaveSeen;
    cx.spawn(async (cx) => {
      try {
        if (!(await this.confirmInflight(entry.key, lease, cx))) return;
        const configError = profileCredentialError(entry);
        if (configError) throw new Error(configError);
        const prevSnap = this.readSnapshots()[entry.key] || null;
        const snapshot = await provider.fetch({
          exec,
          home,
          readTextFile,
          machine: entry.machine,
          profile: entry,
          includeIdentity: this.readPrefs().showEmails,
        });
        if (saved !== shared(ACCOUNTS_SAVE_KEY) || revision !== shared(SHARED_CACHE_REVISION)) return;
        if (!this.ownsInflight(entry.key, lease)) return;
        this.now = Date.now();
        this.writeSnapshot(entry.key, snapshot);
        this.recordHistory(entry.key, snapshot);
        this.maybeAlertLowQuota(entry, prevSnap, snapshot);
        this.writeBackoff(entry.key, null);
        this.writeError(entry.key, null);
      } catch (err) {
        if (saved !== shared(ACCOUNTS_SAVE_KEY) || revision !== shared(SHARED_CACHE_REVISION)) return;
        if (!this.ownsInflight(entry.key, lease)) return;
        const msg = err?.message || String(err);
        const isRateLimited =
          Boolean(err?.rateLimited) ||
          /\b429\b|rate.?limit|too many requests|at capacity/i.test(msg);

        if (isRateLimited) {
          this.writeBackoff(entry.key, nextBackoff(this.readBackoffs()[entry.key], {
            retryAfterSec: err?.retryAfterSec,
            probe: backedOff,
            now: Date.now(),
            steps: BACKOFF_STEPS_MIN,
          }));
          // Keep cached snapshot visible during backoff; don't flash a red error banner.
          this.writeError(entry.key, null);
        } else {
          this.writeBackoff(entry.key, null);
          // Setup problems drop the cached reading; an HTTP error (even "404 Not
          // Found") is transient and keeps it.
          const httpError = /\bHTTP\s*\d{3}\b|\b(?:status|code)\s*\d{3}\b|\b404\b/i.test(msg);
          if (
            !httpError &&
            /credential reference unavailable|not found|enoent|no such file|credentials found|not signed in|not authenticated|not logged in|not enabled|not running|not configured/i.test(
              msg,
            )
          ) {
            this.deleteSnapshot(entry.key);
          }
          this.writeError(entry.key, msg);
        }
      } finally {
        this.releaseInflight(entry.key, lease);
        this.loading[entry.key] = false;
        if (!this.closed) {
          this.syncBarLayout();
          this.syncWindowTitle();
          cx.notify();
        }
      }
    });
  }

  refreshHealth(cx, force = false, machine = this.activeSpaceMachine()) {
    const mKey = machineStorageKey(machine);
    if (this.loadingHealth[mKey]) return;
    const cached = this.readHealthMap()[mKey];
    const now = Date.now();
    const last = Math.max(this.lastHealthPollAt[mKey] || 0, cached?.fetchedAt || 0);
    if (!force && last > 0 && now - last < this.pollIntervalMs()) return;

    const lease = this.claimInflight(`health::${mKey}`, cx);
    if (!lease) return;
    this.loadingHealth[mKey] = true;
    this.lastHealthPollAt[mKey] = now;
    const revision = shared(SHARED_CACHE_REVISION);
    cx.spawn(async (cx) => {
      try {
        if (!(await this.confirmInflight(`health::${mKey}`, lease, cx))) return;
        const health = await fetchMachineHealth({
          exec,
          machine,
          includeIp: this.readPrefs().showEmails,
        });
        if (this.ownsInflight(`health::${mKey}`, lease) && revision === shared(SHARED_CACHE_REVISION)) this.writeHealth(machine, health);
      } catch {
        // Optional info; stay quiet on failure.
      } finally {
        this.releaseInflight(`health::${mKey}`, lease);
        this.loadingHealth[mKey] = false;
        cx.notify();
      }
    });
  }

  refreshLocalTokens(cx, force = false, machine = this.activeSpaceMachine()) {
    if (!this.logsAllowed(machine)) return;
    const mKey = machineStorageKey(machine);
    if (this.loadingTokens[mKey]) return;
    const cached = this.readTokensMap()[mKey];
    const now = Date.now();
    const last = Math.max(this.lastTokensPollAt[mKey] || 0, cached?.fetchedAt || 0);
    if (!force && last > 0 && now - last < this.pollIntervalMs()) return;

    const lease = this.claimInflight(`tokens::${mKey}`, cx);
    if (!lease) return; // Another copy is scanning these logs.
    this.loadingTokens[mKey] = true;
    this.lastTokensPollAt[mKey] = now;
    cx.spawn(async (cx) => {
      try {
        if (!(await this.confirmInflight(`tokens::${mKey}`, lease, cx))) return;
        const revision = shared(SHARED_LOG_REVISION);
        const data = await fetchLocalTokens({ exec, machine, prices: this.livePrices() });
        if (!this.ownsInflight(`tokens::${mKey}`, lease) || revision !== shared(SHARED_LOG_REVISION) || !this.logsAllowed(machine)) return;
        this.writeTokens(machine, data);
      } catch {
        // Optional local stats; stay quiet on failure.
      } finally {
        this.releaseInflight(`tokens::${mKey}`, lease);
        this.loadingTokens[mKey] = false;
        cx.notify();
      }
    });
  }

  refreshLocalLlm(cx, force = false, machine = this.activeSpaceMachine()) {
    if (!this.logsAllowed(machine)) return;
    const mKey = machineStorageKey(machine);
    if (this.loadingLocalLlm[mKey]) return;
    const cached = this.readLocalLlmMap()[mKey];
    const now = Date.now();
    const last = Math.max(this.lastLocalLlmPollAt[mKey] || 0, cached?.fetchedAt || 0);
    if (!force && last > 0 && now - last < this.pollIntervalMs()) return;

    const lease = this.claimInflight(`llm::${mKey}`, cx);
    if (!lease) return;
    this.loadingLocalLlm[mKey] = true;
    this.lastLocalLlmPollAt[mKey] = now;
    cx.spawn(async (cx) => {
      try {
        if (!(await this.confirmInflight(`llm::${mKey}`, lease, cx))) return;
        const revision = shared(SHARED_LOG_REVISION);
        const data = await fetchLocalLlmUsage({ exec, machine });
        if (!this.ownsInflight(`llm::${mKey}`, lease) || revision !== shared(SHARED_LOG_REVISION) || !this.logsAllowed(machine)) return;
        this.writeLocalLlm(machine, data);
      } catch {
        // Optional local LLM stats; stay quiet on failure.
      } finally {
        this.releaseInflight(`llm::${mKey}`, lease);
        this.loadingLocalLlm[mKey] = false;
        cx.notify();
      }
    });
  }

  readPriceCache() {
    return readSharedObject(SHARED_PRICES_KEY, {});
  }

  /** models.dev prices merged with any custom overrides in ai-usage-accounts.json, or null. */
  livePrices() {
    if (this.checkFixtures) return null;
    const custom = this.readCustomPrices();
    const hasCustom = custom && Object.keys(custom).length > 0;
    const live =
      this.readPrefs().priceSource === "live"
        ? (() => {
            const cache = this.readPriceCache();
            return cache.prices && cache.count > 0 ? cache.prices : null;
          })()
        : null;
    if (!live && !hasCustom) return null;
    return { ...(live || {}), ...(hasCustom ? custom : {}) };
  }

  /**
   * OpenRouter per-million rates from the price cache, or null on built-in prices.
   * Local-model savings then fall back to the cloud benchmark tiers.
   */
  liveOpenRouterPrices() {
    if (this.checkFixtures || this.readPrefs().priceSource !== "live") return null;
    const cache = this.readPriceCache();
    const map = cache.openRouter;
    if (!map || typeof map !== "object" || Object.keys(map).length === 0) return null;
    return map;
  }

  /** Recount costs after the price source or list changes. */
  repriceLocalStats(cx) {
    for (const m of this.targetMachines()) this.refreshLocalTokens(cx, true, m);
    cx.spawn(async (cx) => this.refreshAgentSpend(cx));
  }

  setPriceSource(id, cx) {
    if (this.readPrefs().priceSource === id) {
      if (id === "live") this.refreshPrices(cx, true);
      return;
    }
    this.updatePrefs({ priceSource: id });
    if (id === "live") this.refreshPrices(cx, true);
    this.repriceLocalStats(cx);
    cx.notify();
  }

  /** Downloads the models.dev price list at most once a day (every few hours after a failure). */
  refreshPrices(cx, force = false) {
    if (this.checkFixtures || this.loadingPrices || this.readPrefs().priceSource !== "live") return;
    const cache = this.readPriceCache();
    const now = Date.now();
    const due = cache.error ? (cache.checkedAt || 0) + PRICE_RETRY_MS : (cache.fetchedAt || 0) + PRICE_REFRESH_MS;
    // A cached list without an openRouter block (written before that block existed)
    // is stale, so refetch once without ETag instead of waiting out the day.
    const missingRoutes = Boolean(cache.prices && !cache.openRouter);
    if (!force && !missingRoutes && now < due) return;
    if (!this.claimCommand("price-list", 60 * 1000)) return; // one copy fetches
    this.loadingPrices = true;
    cx.spawn(async (cx) => {
      try {
        // Re-fetch without the etag when the routes are missing, or models.dev would
        // answer 304 and we'd never learn them.
        const res = await fetchPriceList({ exec, etag: cache.prices && !missingRoutes ? cache.etag || "" : "" });
        const at = Date.now();
        if (res.notModified) {
          setShared(SHARED_PRICES_KEY, { ...cache, fetchedAt: at, checkedAt: at, error: null });
        } else {
          setShared(SHARED_PRICES_KEY, {
            fetchedAt: at,
            checkedAt: at,
            etag: res.etag,
            count: res.count,
            prices: res.prices,
            openRouter: res.openRouter,
            error: null,
          });
          if (JSON.stringify(res.prices) !== JSON.stringify(cache.prices || null)) {
            this.repriceLocalStats(cx);
          }
        }
      } catch {
        setShared(SHARED_PRICES_KEY, { ...cache, checkedAt: Date.now(), error: "Could not refresh API prices." });
      } finally {
        this.loadingPrices = false;
        cx.notify();
      }
    });
  }

  refreshIncidents(cx, force = false) {
    if (this.loadingIncidents) return;
    const now = Date.now();
    const minGap = Math.max(this.pollIntervalMs(), 5 * 60 * 1000);
    const sharedLast = shared("ai-usage-monitor.incidents-at.v1") || 0;
    const last = Math.max(this.lastIncidentsPollAt, sharedLast);
    if (!force && last > 0 && now - last < minGap) return;

    const providerIds = this.visibleProviders().map((p) => p.id);
    if (providerIds.length === 0) return;

    const lease = this.claimInflight("incidents", cx);
    if (!lease) return; // Another copy is already polling status pages.
    this.loadingIncidents = true;
    this.lastIncidentsPollAt = now;
    setShared("ai-usage-monitor.incidents-at.v1", now);
    const revision = shared(SHARED_CACHE_REVISION);
    cx.spawn(async (cx) => {
      try {
        if (!(await this.confirmInflight("incidents", lease, cx))) return;
        const next = await fetchProviderIncidents({ exec, providerIds });
        if (this.ownsInflight("incidents", lease) && revision === shared(SHARED_CACHE_REVISION) && next && Object.keys(next).length > 0) {
          const prev = readSharedObject(SHARED_INCIDENTS_KEY, {});
          setShared(SHARED_INCIDENTS_KEY, { ...prev, ...next });
          this.maybeAlertIncidents(prev, next);
          this.syncWindowTitle();
        }
      } catch {
        // Public status feeds are best-effort.
      } finally {
        this.releaseInflight("incidents", lease);
        this.loadingIncidents = false;
        cx.notify();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Aggregation, Copy Summary & Local JSON/CSV Export
  // ---------------------------------------------------------------------------

  aggregateLocalTokens(machinesList) {
    machinesList = machinesList.filter((m) => this.logsAllowed(m));
    const map = this.readTokensMap();
    const today = { tokens: 0, costUsd: 0, cacheSavedUsd: 0, cacheWeighted: 0, turns: 0 };
    const week = { tokens: 0, costUsd: 0, cacheSavedUsd: 0, cacheWeighted: 0, turns: 0 };
    const month = { tokens: 0, costUsd: 0, cacheSavedUsd: 0, cacheWeighted: 0, turns: 0 };
    const projMap = new Map();
    const modelMap = new Map();
    const dailyMap = new Map();
    let count = 0;
    let partial = false;
    const partialReasons = new Set();

    for (const m of machinesList) {
      const d = map[machineStorageKey(m)];
      partial ||= d?.partial === true;
      for (const reason of d?.partialReasons || []) partialReasons.add(reason);
      if (!d || (!d.today?.tokens && !d.week?.tokens && !d.month?.tokens)) continue;
      count++;
      for (const [src, dst] of [
        [d.today, today],
        [d.week, week],
        [d.month, month],
      ]) {
        if (!src) continue;
        dst.tokens += src.tokens || 0;
        dst.costUsd += src.costUsd || 0;
        dst.cacheSavedUsd += src.cacheSavedUsd || 0;
        dst.cacheWeighted += (src.tokens || 0) * (src.cacheHitPct || 0);
        dst.turns += src.turns || 0;
      }

      for (const day of d.daily || []) {
        if (!day?.date) continue;
        const prev = dailyMap.get(day.date) || { date: day.date, costUsd: 0, tokens: 0, turns: 0 };
        prev.costUsd += Number(day.costUsd || 0);
        prev.tokens += Number(day.tokens || 0);
        prev.turns += Number(day.turns || 0);
        dailyMap.set(day.date, prev);
      }

      const rawByProj = d.byProject && typeof d.byProject === "object" ? Object.values(d.byProject) : d.topProjects || [];
      for (const p of rawByProj) {
        if (!p?.name) continue;
        const key = p.name.toLowerCase();
        const prev = projMap.get(key) || {
          name: p.name,
          todayUsd: 0,
          todayTokens: 0,
          costUsd: 0,
          tokens: 0,
        };
        prev.todayUsd += p.todayUsd || 0;
        prev.todayTokens += p.todayTokens || 0;
        prev.costUsd += p.costUsd || 0;
        prev.tokens += p.tokens || 0;
        projMap.set(key, prev);
      }

      for (const tm of d.topModels || []) {
        if (!tm?.model) continue;
        const key = `${tm.provider || ""}:${tm.model}`;
        const prev = modelMap.get(key) || {
          model: tm.model,
          provider: tm.provider || "",
          costUsd: 0,
          tokens: 0,
        };
        prev.costUsd += tm.costUsd || 0;
        prev.tokens += tm.tokens || 0;
        modelMap.set(key, prev);
      }
    }
    if (count === 0 && !partial) return null;

    const byProject = {};
    for (const [k, v] of projMap.entries()) byProject[k] = v;

    return {
      today: {
        ...today,
        cacheHitPct: today.tokens > 0 ? Math.round(today.cacheWeighted / today.tokens) : 0,
      },
      week: {
        ...week,
        cacheHitPct: week.tokens > 0 ? Math.round(week.cacheWeighted / week.tokens) : 0,
      },
      month: {
        ...month,
        cacheHitPct: month.tokens > 0 ? Math.round(month.cacheWeighted / month.tokens) : 0,
      },
      partial,
      partialReasons: [...partialReasons],
      byProject,
      topProjects: [...projMap.values()].sort((a, b) => b.costUsd - a.costUsd).slice(0, 4),
      topModels: [...modelMap.values()].sort((a, b) => b.costUsd - a.costUsd).slice(0, 4),
      daily: [...dailyMap.values()]
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-30)
        .map((x) => ({ ...x, costUsd: Math.round(x.costUsd * 100) / 100 })),
    };
  }

  aggregateLocalLlmSavings(machinesList, runtimeFilter = null) {
    machinesList = machinesList.filter((m) => this.logsAllowed(m));
    const map = this.readLocalLlmMap();
    const rawList = machinesList.map((m) => map[machineStorageKey(m)]).filter(Boolean);
    return summarizeLocalLlmSavings(rawList, {
      baseline: this.readPrefs().localLlmBaseline || "auto",
      runtimeFilter,
      openRouterPrices: this.liveOpenRouterPrices(),
    });
  }

  copySummary(cx) {
    const machinesList = this.targetMachines();
    const snapshots = this.readSnapshots();
    const liveItems = this.allLiveItems(machinesList, snapshots);
    const lines = ["AI Usage Monitor"];
    const redact = !this.readPrefs().showEmails || !this.readPrefs().exportDetails;
    const name = makeNamer(redact);
    for (const { provider, entry, snap: raw } of liveItems) {
      const snap = redact ? privateSnapshot(raw) : raw;
      const profile = entry.label && !(redact && entry.isDefault) ? name("profile", entry.label) : "";
      const label = profile ? ` (${profile})` : "";
      const reset =
        snap.nextResetMs && snap.nextResetMs > this.now
          ? ` · resets in ${formatDuration(snap.nextResetMs - this.now)}`
          : "";
      const buckets = compactBucketLine(snap);
      lines.push(`- ${provider.shortName}${label}: ${snap.summary}${buckets ? ` [${buckets}]` : ""}${reset}`);
    }
    const tokSummary = this.aggregateLocalTokens(machinesList);
    if (tokSummary && tokSummary.week.tokens > 0) {
      const cacheSavedNote = tokSummary.week.cacheSavedUsd >= 0.5 ? ` · cache saved $${tokSummary.week.cacheSavedUsd.toFixed(2)}` : "";
      lines.push(
        `Local ROI: $${tokSummary.today.costUsd.toFixed(2)} today (${formatTokensCompact(tokSummary.today.tokens)} tok, ${tokSummary.today.cacheHitPct}% cache) · $${tokSummary.week.costUsd.toFixed(2)} / 7d${cacheSavedNote} · MTD $${tokSummary.month.costUsd.toFixed(2)}`,
      );
    }
    const llmSavings = this.aggregateLocalLlmSavings(machinesList);
    if (llmSavings && llmSavings.week.tokens > 0) {
      lines.push(
        `Local LLM Saved: $${llmSavings.week.savedUsd.toFixed(2)} / 7d (${formatTokensCompact(llmSavings.week.tokens)} tok · MTD $${llmSavings.month.savedUsd.toFixed(2)})`,
      );
      if (llmSavings.openRouter?.available && llmSavings.openRouter.weekTokens > 0) {
        lines.push(
          `Same on OpenRouter routes: ~$${llmSavings.openRouter.weekUsd.toFixed(2)} / 7d (${llmSavings.openRouter.pricedModels} matched models)`,
        );
      }
    }
    const text = lines.join("\n");
    cx.spawn(async (cx) => {
      try {
        await copyReportText(exec, writeTextFile, home(), window()?.platform, text);
        this.copiedUntil = Date.now() + 2000;
        cx.notify();
        await cx.sleep(2100);
        cx.notify();
      } catch {
        // Ignore clipboard errors.
      }
    });
  }

  copyWeeklyWrapped(cx) {
    const machinesList = this.targetMachines();
    const localTokens = this.aggregateLocalTokens(machinesList);
    const localLlmSavings = this.aggregateLocalLlmSavings(machinesList);
    const prefs = this.readPrefs();
    const text = buildWeeklyWrapped({
      localTokens,
      localLlmSavings,
      monthlyBudgetUsd: prefs.monthlyBudgetUsd,
      now: this.now,
      redact: !prefs.showEmails || !prefs.exportDetails,
    });
    cx.spawn(async (cx) => {
      try {
        await copyReportText(exec, writeTextFile, home(), window()?.platform, text);
        this.exportStatusMsg = "Copied 7d Wrapped summary";
        cx.notify();
        await cx.sleep(3500);
        this.exportStatusMsg = null;
        cx.notify();
      } catch {
        this.exportStatusMsg = "Could not copy Wrapped summary";
        cx.notify();
      }
    });
  }

  exportReport(format, cx) {
    const machinesList = this.targetMachines();
    const snapshots = this.readSnapshots();
    const liveItems = this.allLiveItems(machinesList, snapshots);
    const localTokens = this.aggregateLocalTokens(machinesList);
    const localLlmSavings = this.aggregateLocalLlmSavings(machinesList);
    const incidents = this.readIncidentsMap();
    const content =
      format === "csv"
        ? buildCsvReport({ liveItems, localTokens, localLlmSavings, now: this.now, redact: !this.readPrefs().showEmails || !this.readPrefs().exportDetails })
        : buildJsonReport({ liveItems, localTokens, localLlmSavings, incidents, now: this.now, redact: !this.readPrefs().showEmails || !this.readPrefs().exportDetails });

    cx.spawn(async (cx) => {
      try {
        const savedPath = await exportReportFile(exec, writeTextFile, home(), format, content, this.now);
        this.exportStatusMsg = `Saved ${savedPath}`;
        cx.notify();
        await cx.sleep(4000);
        this.exportStatusMsg = null;
        cx.notify();
      } catch (err) {
        this.exportStatusMsg = `Export failed: ${err?.message || String(err)}`;
        cx.notify();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Bottom Bar & Side Panel Setup (in-app replacement for install.sh --with-bar)
  // ---------------------------------------------------------------------------

  /** Where our blocks live right now: shown layout, main-usage on disk, or nowhere. */
  usageLayoutStatus() {
    const current = String(shared("layout") || "main");
    const blocks = usageBlocksIn(layout());
    let exists = false;
    try {
      exists = (layouts() || []).includes(USAGE_LAYOUT);
    } catch {
      exists = false;
    }
    return {
      current,
      exists,
      inCurrent: blocks.bar || blocks.panel,
      bar: blocks.bar,
      panel: blocks.panel,
    };
  }

  setupUsageLayout(cx) {
    if (checking() || this.layoutSetupBusy) return;
    const status = this.usageLayoutStatus();
    this.layoutSetupBusy = true;
    this.layoutSetupError = null;
    this.layoutSetupMsg = status.exists ? `Updating ${USAGE_LAYOUT}…` : `Creating ${USAGE_LAYOUT}…`;
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        // Copy what the person is looking at when we can attach to it, else Herdr's `main`.
        const sourceName =
          status.current !== USAGE_LAYOUT && layoutHasAnchors(layout()) ? status.current : "main";
        const result = await writeUsageLayout({
          exec,
          appHomeDir: appHome(),
          sourceName,
        });
        if (!result.ok) throw new Error(result.error);
        if (status.current !== USAGE_LAYOUT) {
          localStorage.setItem(PREV_LAYOUT_STORAGE_KEY, status.current);
        }
        this.layoutSetupMsg = result.changed
          ? `Bar & side panel added to ${USAGE_LAYOUT}`
          : `${USAGE_LAYOUT} already has the bar & side panel`;
        this.layoutSetupBusy = false;
        cx.notify();
        if (status.current !== USAGE_LAYOUT) {
          notify({
            title: "AI Usage bar & side panel ready",
            body: `Switched to the "${USAGE_LAYOUT}" layout. Cmd/Ctrl+Shift+U toggles the side panel; Ctrl+Shift+L cycles layouts.`,
            level: "info",
          });
          // Last: switching closes floating windows and restarts this copy.
          run("layout.switch", { name: USAGE_LAYOUT });
        }
      } catch (err) {
        this.layoutSetupMsg = null;
        this.layoutSetupError = `Setup failed: ${err?.message || String(err)}`;
        this.layoutSetupBusy = false;
        cx.notify();
      }
    });
  }

  /** Layout to return to from main-usage: the one remembered at setup, else `main`. */
  previousLayoutName() {
    const remembered = localStorage.getItem(PREV_LAYOUT_STORAGE_KEY);
    let available = [];
    try {
      available = layouts() || [];
    } catch {
      available = [];
    }
    return remembered && remembered !== USAGE_LAYOUT && available.includes(remembered) ? remembered : "main";
  }

  switchToLayout(name) {
    if (checking()) return;
    const current = String(shared("layout") || "main");
    if (current !== USAGE_LAYOUT && name === USAGE_LAYOUT) {
      localStorage.setItem(PREV_LAYOUT_STORAGE_KEY, current);
    }
    try {
      run("layout.switch", { name });
    } catch {
      // Layout unavailable.
    }
  }

  /** Deletes main-usage.json. Only offered while another layout is shown. */
  removeUsageLayout(cx) {
    if (checking() || this.layoutSetupBusy) return;
    const status = this.usageLayoutStatus();
    if (!status.exists || status.current === USAGE_LAYOUT) return;
    this.layoutSetupBusy = true;
    this.layoutSetupError = null;
    cx.spawn(async (cx) => {
      try {
        await removeUsageLayout(exec, appHome());
        localStorage.removeItem(PREV_LAYOUT_STORAGE_KEY);
        this.layoutSetupMsg = `Removed the ${USAGE_LAYOUT} layout`;
      } catch (err) {
        this.layoutSetupMsg = null;
        this.layoutSetupError = `Remove failed: ${err?.message || String(err)}`;
      }
      this.layoutSetupBusy = false;
      cx.notify();
    });
  }

  // keys.json can't bind per platform, so the shipped file binds both
  // Cmd+Shift+U and Ctrl+Shift+U. Drop this mod's copy of the one that isn't
  // this platform's (on macOS, Ctrl+Shift+U would only take a key from
  // terminal programs). Cheap check first: most starts find nothing to do.
  pruneForeignShortcut(cx) {
    const platform = window()?.platform;
    if (!platform) return;
    const drop = foreignShortcut(platform);
    let bound = false;
    try {
      bound = (keys() || []).some((k) => String(k?.keys || "").toLowerCase() === drop);
    } catch {
      bound = false;
    }
    if (!bound) return;
    cx.spawn(async () => {
      try {
        await pruneShortcutsFile({ exec, appHomeDir: appHome(), platform });
      } catch {
        // Leave keys.json as it is.
      }
    });
  }

  openSplitPane(providerId) {
    run("pane.split", {
      direction: "right",
      mod: "ai-usage-monitor",
      props: providerId && providerId !== "all" ? { provider: providerId } : undefined,
    });
  }

  onKeyDown(e, cx) {
    const hasCmdOrCtrl = Boolean(e.modifiers?.platform || e.modifiers?.control);
    const hasAlt = Boolean(e.modifiers?.alt);
    if (
      e.keystroke === "cmd-shift-u" ||
      e.keystroke === "ctrl-shift-u" ||
      (e.key === "u" && e.modifiers?.shift && hasCmdOrCtrl && !hasAlt)
    ) {
      if (props()?.overlay) {
        cx.stop_propagation();
        closeOverlay(props().overlay);
        return;
      }
      if (this.isPanelMode()) {
        cx.stop_propagation();
        run("layout.hide", { id: PANEL_BLOCK_ID });
        return;
      }
    }
    if (e.key === "escape") {
      if (this.showProviderPicker) {
        this.showProviderPicker = false;
        cx.notify();
        return;
      }
      if (this.showSettings) {
        this.showSettings = false;
        cx.notify();
        return;
      }
      if (props()?.overlay) {
        closeOverlay(props().overlay);
        return;
      }
      if (this.isPanelMode()) {
        run("layout.hide", { id: "ai-usage-panel" });
        return;
      }
    }
    if (this.showSettings || hasCmdOrCtrl || hasAlt) return;

    if (e.key === "r" && e.modifiers?.shift) {
      this.refreshAccountsConfig(cx, true);
      this.refreshAll(cx, true);
      return;
    }
    if (e.key === "r") {
      if (this.selectedId === "all") this.refreshAll(cx, true);
      else this.refreshProvider(this.selectedId, cx, true);
      return;
    }
    if (e.key === "0") {
      this.selectTab("all", cx);
      return;
    }
    const visible = this.visibleProviders();
    const idx = Number(e.key) - 1;
    if (Number.isInteger(idx) && idx >= 0 && idx < visible.length) {
      this.selectTab(visible[idx].id, cx);
    }
  }

  // ---------------------------------------------------------------------------
  // Chrome: Header & Provider Tabs
  // ---------------------------------------------------------------------------

  renderHeader(t, machinesList, snapshots) {
    const stop = (_e, cx) => cx.stop_propagation();
    const isOverlay = Boolean(props()?.overlay);
    const hasRemotes = this.availableMachines().length > 0;
    const autoOn = this.readPrefs().autoRefresh !== false;
    const isAll = this.selectedId === "all";
    const activeProvider = isAll ? null : getProvider(this.selectedId);
    const activeEntries = isAll
      ? this.visibleProviders().flatMap((p) => this.entriesForProvider(p.id, machinesList))
      : this.entriesForProvider(activeProvider.id, machinesList);
    const isLoading = activeEntries.some((e) => this.loading[e.key]);

    let newestAt = 0;
    for (const e of activeEntries) {
      const snap = snapshots[e.key];
      if (snap?.fetchedAt && snap.fetchedAt > newestAt) newestAt = snap.fetchedAt;
    }
    const statusText = isLoading
      ? isAll
        ? "Syncing providers…"
        : `Syncing ${activeProvider.shortName}…`
      : formatRelativeAge(newestAt, this.now);

    return h_flex()
      .px(12)
      .py(9)
      .gap(6)
      .items_center()
      .bg(t.chrome)
      .border_b(1)
      .border_color(t.border)
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(8)
          .items_center()
          .child(
            svg("mods/ai-usage-monitor/icons/gauge.svg")
              .size(16)
              .flex_none()
              .text_color(t.accent),
          )
          .child(
            v_flex()
              .min_w(0)
              .gap(1)
              .child(
                div()
                  .text_size(13)
                  .font_semibold()
                  .text_color(t.foreground)
                  .truncate()
                  .child("AI Usage Monitor"),
              )
              .child(
                div()
                  .text_size(10.5)
                  .text_color(t.dim)
                  .truncate()
                  .child(statusText),
              ),
          ),
      )
      .when(hasRemotes, (el) =>
        el.child(
          div()
            .id("cycle-machine")
            .px(7)
            .h(24)
            .flex()
            .items_center()
            .rounded(6)
            .border(1)
            .border_color(this.machineMode() === "all" ? t.accent : t.border)
            .bg(this.machineMode() === "all" ? t.selected : t.surface)
            .text_size(10.5)
            .text_color(this.machineMode() === "all" ? t.foreground : t.muted)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_mouse_down("left", stop)
            .on_click((_e, cx) => this.cycleMachine(cx))
            .child(this.machineLabel(machinesList)),
        ),
      )
      .child(
        div()
          .id("toggle-auto")
          .px(7)
          .h(24)
          .flex()
          .items_center()
          .rounded(6)
          .border(1)
          .border_color(autoOn ? t.accent : t.border)
          .bg(autoOn ? t.selected : t.surface)
          .text_size(10.5)
          .text_color(autoOn ? t.foreground : t.dim)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => this.cycleRefreshInterval(cx))
          .child(autoOn ? `${this.readPrefs().refreshIntervalMin}m` : "Off"),
      )
      .child(
        HoverCard.new("copy-summary-hover")
          .anchor("top_right")
          .open_delay(180)
          .close_delay(120)
          .trigger(
            div()
              .id("copy-summary-btn")
              .size(24)
              .flex()
              .items_center()
              .justify_center()
              .rounded(6)
              .border(1)
              .border_color(Date.now() < this.copiedUntil ? t.done : t.border)
              .bg(t.surface)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => this.copySummary(cx))
              .child(
                Date.now() < this.copiedUntil
                  ? svg("mods/ai-usage-monitor/icons/check.svg")
                      .size(12)
                      .text_color(t.done)
                  : svg("mods/ai-usage-monitor/icons/copy.svg")
                      .size(12)
                      .text_color(t.muted),
              ),
          )
          .content(
            v_flex()
              .w(232)
              .px(10)
              .py(8)
              .gap(3)
              .rounded(8)
              .bg(t.popover)
              .border(1)
              .border_color(t.border)
              .shadow_md()
              .child(
                div()
                  .text_size(11)
                  .font_semibold()
                  .text_color(Date.now() < this.copiedUntil ? t.done : t.foreground)
                  .child(
                    Date.now() < this.copiedUntil
                      ? "Copied to clipboard"
                      : "Copy Status Summary",
                  ),
              )
              .child(
                div()
                  .text_size(10)
                  .text_color(t.muted)
                  .child(
                    "Copies live quotas, reset timers, local token ROI, and local LLM savings as plain text (no keys or prompts).",
                  ),
              ),
          ),
      )
      .child(
        div()
          .id("toggle-settings")
          .px(7)
          .h(24)
          .flex()
          .items_center()
          .rounded(6)
          .border(1)
          .border_color(this.showSettings ? t.accent : t.border)
          .bg(this.showSettings ? t.selected : t.surface)
          .text_size(10.5)
          .text_color(this.showSettings ? t.foreground : t.muted)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => {
            this.showSettings = !this.showSettings;
            if (this.showSettings) this.showProviderPicker = false;
            this.profileErrorMsg = null;
            this.profileStatusMsg = null;
            cx.notify();
          })
          .child("Profiles"),
      )
      .child(
        div()
          .id("refresh-btn")
          .size(24)
          .flex()
          .items_center()
          .justify_center()
          .rounded(6)
          .border(1)
          .border_color(t.border)
          .bg(t.raised)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => {
            if (isAll || this.showSettings) {
              this.refreshAccountsConfig(cx, true);
              this.refreshAll(cx, true);
            } else {
              this.refreshProvider(activeProvider.id, cx, true);
            }
          })
          .child(
            isLoading
              ? svg("mods/ai-usage-monitor/icons/refresh.svg")
                  .size(12)
                  .text_color(t.accent)
                  .spin(900)
              : svg("mods/ai-usage-monitor/icons/refresh.svg")
                  .size(12)
                  .text_color(t.muted),
          ),
      )
      .when(isOverlay, (el) =>
        el
          .child(
            div()
              .id("pin-pane")
              .px(7)
              .h(24)
              .flex()
              .items_center()
              .rounded(6)
              .border(1)
              .border_color(t.border)
              .bg(t.surface)
              .text_size(10.5)
              .text_color(t.muted)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_mouse_down("left", stop)
              .on_click(() => {
                const overlayId = props()?.overlay;
                if (overlayId) closeOverlay(overlayId);
                if (findLayoutNode(layout(), "ai-usage-panel")) {
                  run("layout.show", { id: "ai-usage-panel" });
                } else {
                  this.openSplitPane(this.selectedId);
                }
              })
              .child("Dock"),
          )
          .child(
            div()
              .id("close-overlay")
              .size(24)
              .flex()
              .items_center()
              .justify_center()
              .rounded(6)
              .text_size(12)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_mouse_down("left", stop)
              .on_click(() => closeOverlay(props().overlay))
              .child("×"),
          ),
      )
      .when(!isOverlay && this.isPanelMode(), (el) =>
        el.child(
          div()
            .id("close-panel")
            .size(24)
            .flex()
            .items_center()
            .justify_center()
            .rounded(6)
            .text_size(12)
            .text_color(t.dim)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_mouse_down("left", stop)
            .on_click(() => run("layout.hide", { id: "ai-usage-panel" }))
            .child("×"),
        ),
      );
  }

  renderProviderTabs(t, machinesList, snapshots) {
    const stop = (_e, cx) => cx.stop_propagation();
    const visible = this.visibleProviders();
    const allLive = this.allLiveItems(machinesList, snapshots);
    const allActive = !this.showSettings && this.selectedId === "all";
    const incidents = this.readIncidentsMap();

    return h_flex()
      .px(12)
      .py(7)
      .gap(5)
      .flex_wrap()
      .items_center()
      .bg(t.surface)
      .border_b(1)
      .border_color(t.border)
      .child(
        h_flex()
          .id("provider-tab-all")
          .h(26)
          .px(9)
          .gap(5)
          .items_center()
          .rounded(7)
          .border(1)
          .border_color(allActive ? t.accent : t.border)
          .bg(allActive ? t.selected : t.background)
          .cursor_pointer()
          .hover((s) => s.bg(allActive ? t.selected : t.hover))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => this.selectTab("all", cx))
          .child(
            div()
              .text_size(11.5)
              .font_medium()
              .text_color(allActive ? t.foreground : t.muted)
              .child("All"),
          )
          .when(allLive.length > 0, (el) =>
            el.child(div().text_size(10).text_color(t.dim).child(String(allLive.length))),
          ),
      )
      .children(
        visible.map((p) => {
          const active = !this.showSettings && p.id === this.selectedId;
          const entries = this.entriesForProvider(p.id, machinesList);
          const liveSnaps = entries.map((e) => snapshots[e.key]).filter(Boolean);
          const isLoad = entries.some((e) => this.loading[e.key]);
          const sum = liveSnaps.length > 0 ? summarizeMulti(liveSnaps, "min") : null;
          const inc = incidents[p.id];
          const hasInc = Boolean(inc && inc.indicator && inc.indicator !== "none");
          const dotColor = hasInc
            ? inc.indicator === "major" || inc.indicator === "critical"
              ? t.blocked
              : t.working
            : sum
              ? healthColor(t, sum.maxFrac)
              : isLoad
                ? t.accent
                : t.dim;
          const badgeText = sum ? sum.text : isLoad ? "…" : null;

          const tab = h_flex()
            .id(`provider-tab-${p.id}`)
            .h(26)
            .px(8)
            .gap(5)
            .items_center()
            .rounded(7)
            .border(1)
            .border_color(active ? t.accent : t.border)
            .bg(active ? t.selected : t.background)
            .cursor_pointer()
            .hover((s) => s.bg(active ? t.selected : t.hover))
            .on_mouse_down("left", stop)
            .on_click((_e, cx) => this.selectTab(p.id, cx))
            .child(div().size(5).rounded_full().bg(dotColor))
            .child(
              div()
                .text_size(11.5)
                .font_medium()
                .text_color(active ? t.foreground : t.muted)
                .child(p.shortName),
            )
            .when(Boolean(badgeText), (el) =>
              el.child(div().text_size(10).text_color(t.muted).child(badgeText)),
            );
          return this.withProviderDrag(tab, p.id, t);
        }),
      )
      .child(
        div()
          .id("provider-picker-toggle")
          .size(26)
          .flex()
          .items_center()
          .justify_center()
          .rounded(7)
          .border(1)
          .border_color(this.showProviderPicker ? t.accent : t.border)
          .bg(this.showProviderPicker ? t.selected : t.background)
          .text_size(13)
          .font_medium()
          .text_color(this.showProviderPicker ? t.foreground : t.muted)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => {
            this.showProviderPicker = !this.showProviderPicker;
            cx.notify();
          })
          .child("+"),
      );
  }

  /** First-run nudge (floating window / split pane) when the shown layout has no bar or panel yet. */
  renderLayoutSetupHint(t) {
    if (localStorage.getItem(LAYOUT_HINT_DISMISSED_KEY) === "1") return null;
    const st = this.usageLayoutStatus();
    if (st.inCurrent) return null;
    const stop = (_e, cx) => cx.stop_propagation();
    const btn = (id, label, primary, onClick) =>
      div()
        .id(id)
        .px(8)
        .h(22)
        .flex()
        .items_center()
        .rounded(6)
        .border(1)
        .border_color(primary ? t.accent : t.border)
        .bg(primary ? t.solid : t.background)
        .text_size(10.5)
        .text_color(primary ? t.solid_foreground : t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(primary ? t.accent : t.hover))
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => onClick(cx))
        .child(label);
    return h_flex()
      .id("layout-setup-hint")
      .p(10)
      .gap(8)
      .items_center()
      .justify_between()
      .rounded(8)
      .border(1)
      .border_color(t.border)
      .bg(t.surface)
      .child(
        div()
          .flex_1()
          .min_w(0)
          .text_size(11)
          .text_color(t.muted)
          .child(
            st.exists
              ? `The bottom usage bar & side panel are in the "${USAGE_LAYOUT}" layout.`
              : "Want a bottom usage bar and a side panel that stays across tabs?",
          ),
      )
      .child(
        h_flex()
          .gap(6)
          .child(
            st.exists
              ? btn("hint-use-layout", `Use ${USAGE_LAYOUT}`, true, (cx) => this.setupUsageLayout(cx))
              : btn("hint-setup-layout", "Set up", true, (cx) => this.setupUsageLayout(cx)),
          )
          .child(
            btn("hint-dismiss-layout", "Not now", false, (cx) => {
              localStorage.setItem(LAYOUT_HINT_DISMISSED_KEY, "1");
              cx.notify();
            }),
          ),
      );
  }

  renderSettingsNavBar(t) {
    const stop = (_e, cx) => cx.stop_propagation();
    const backTarget =
      this.selectedId === "all" ? "All" : getProvider(this.selectedId)?.shortName || "Overview";
    return h_flex()
      .id("settings-nav-bar")
      .px(12)
      .py(7)
      .gap(8)
      .items_center()
      .justify_between()
      .bg(t.surface)
      .border_b(1)
      .border_color(t.border)
      .child(
        div()
          .id("settings-back-btn")
          .h(26)
          .px(9)
          .flex()
          .items_center()
          .rounded(7)
          .border(1)
          .border_color(t.border)
          .bg(t.background)
          .text_size(11.5)
          .font_medium()
          .text_color(t.foreground)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).border_color(t.accent))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => {
            this.showSettings = false;
            cx.notify();
          })
          .child(`← Back to ${backTarget}`),
      )
      .child(
        div()
          .text_size(11)
          .font_medium()
          .text_color(t.dim)
          .child("Settings & Profiles"),
      );
  }

  /** Bounded cleanup when this copy closes: hand back every lease it holds right away. */
  async close(cx) {
    this.closed = true;
    ++this.accountsRead;
    try {
      this.stopLogWatch();
      for (const [key, token] of this.heldLeases) this.releaseInflight(key, token);
    } catch {
      // Best effort: leases also expire on their own.
    }
  }

  render(cx) {
    setShowEmails(this.readPrefs().showEmails);
    setKnownMachines(this.availableMachines());
    const t = theme();
    const snapshots = this.readSnapshots();
    const errors = this.readErrors();

    if (this.isBarMode()) {
      return renderBarView(this, t, this.activeSpaceMachine(), snapshots);
    }

    if (this.isSidebarMode()) {
      return renderSidebarView(this, t, this.activeSpaceMachine(), snapshots);
    }

    const machinesList = this.targetMachines();
    const isAll = this.selectedId === "all";
    const provider = isAll ? null : getProvider(this.selectedId);
    const entries = isAll ? [] : this.entriesForProvider(provider.id, machinesList);
    const isPanel = this.isPanelMode();

    const mainBodyEl = this.showSettings
      ? renderSettingsView(this, t)
      : isAll
        ? renderOverviewView(this, t, machinesList, snapshots)
        : renderProviderView(this, t, provider, machinesList, entries, snapshots, errors);
    const setupHint = this.showSettings || isPanel ? null : this.renderLayoutSetupHint(t);
    const detectHint = this.showSettings ? null : this.renderDetectHint(t);
    const bodyEl =
      setupHint || detectHint
        ? v_flex()
            .gap(10)
            .when(Boolean(detectHint), (el) => el.child(detectHint))
            .when(Boolean(setupHint), (el) => el.child(setupHint))
            .child(mainBodyEl)
        : mainBodyEl;

    const footerLeft = this.showSettings
      ? `Saves to ~/.config/herdr-app/${ACCOUNTS_FILENAME}`
      : isAll
        ? "All providers overview"
        : provider.commandHint || "";

    const visibleCount = this.visibleProviders().length;

    return v_flex()
      .id("ai-usage-monitor-root")
      .track_focus(this.handle)
      .on_mouse_down("left", () => this.handle.focus())
      .on_key_down((e, cx) => this.onKeyDown(e, cx))
      .size_full()
      .min_h(0)
      .when(isPanel, (el) => el.rounded(10).overflow_hidden().border_1().border_color(t.border))
      .bg(t.background)
      .text_color(t.foreground)
      .child(this.renderHeader(t, machinesList, snapshots))
      .child(
        this.showSettings
          ? this.renderSettingsNavBar(t)
          : this.renderProviderTabs(t, machinesList, snapshots),
      )
      .when(!this.showSettings && this.showProviderPicker, (el) =>
        el.child(renderProviderPicker(this, t)),
      )
      .child(
        v_flex()
          .id("ai-usage-scroll")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .p(12)
          .child(bodyEl),
      )
      .child(
        h_flex()
          .px(12)
          .py(7)
          .items_center()
          .justify_between()
          .bg(t.chrome)
          .border_t(1)
          .border_color(t.border)
          .text_size(10.5)
          .text_color(t.dim)
          .child(div().truncate().child(footerLeft))
          .child(
            div()
              .flex_none()
              .child(
                visibleCount > 0 ? `0 all · 1-${visibleCount} tabs · r refresh` : "0 all · r refresh",
              ),
          ),
      );
  }
}
