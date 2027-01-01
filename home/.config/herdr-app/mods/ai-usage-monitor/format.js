// Pure formatting & status helpers for usage meters and reset timers.

const EPOCH_CUTOFF_MS = Date.UTC(2000, 0, 1);

export function clampFraction(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

export function formatPercent(fraction) {
  const pct = clampFraction(fraction) * 100;
  if (pct === 0 || pct === 100) return `${Math.round(pct)}%`;
  if (pct < 1) return "<1%";
  return `${Math.round(pct)}%`;
}

export function parseResetTime(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    // Heuristic: values under 1e12 are Unix seconds; otherwise milliseconds.
    const ms = value < 1e12 ? value * 1000 : value;
    return ms >= EPOCH_CUTOFF_MS ? ms : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return parseResetTime(Number(trimmed));
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms) || ms < EPOCH_CUTOFF_MS) return null;
  return ms;
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "now";
  const totalMinutes = Math.floor(ms / 60000);
  if (totalMinutes < 1) return "<1m";
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${minutes}m`;
}

export function formatResetClock(ms, now = Date.now()) {
  if (!ms) return "";
  const d = new Date(ms);
  const current = new Date(now);
  const sameDay =
    d.getFullYear() === current.getFullYear() &&
    d.getMonth() === current.getMonth() &&
    d.getDate() === current.getDate();

  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (sameDay) return `${hh}:${mm}`;

  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[d.getMonth()]} ${d.getDate()}, ${hh}:${mm}`;
}

export function formatRelativeAge(timestampMs, now = Date.now()) {
  if (!timestampMs) return "Not synced yet";
  const diff = Math.max(0, now - timestampMs);
  if (diff < 15000) return "Updated just now";
  if (diff < 60000) return `Updated ${Math.floor(diff / 1000)}s ago`;
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `Updated ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `Updated ${hrs}h ago`;
}

export const QUOTA_ALERT_USED_PCT = 80;
export const QUOTA_ERROR_USED_PCT = 95;

export function healthLevel(fraction) {
  const usedPct = 100 - Math.round(clampFraction(fraction) * 100);
  if (usedPct >= QUOTA_ERROR_USED_PCT) return "critical";
  if (usedPct >= QUOTA_ALERT_USED_PCT) return "warning";
  return "good";
}

export function healthColor(t, fraction) {
  const level = healthLevel(fraction);
  if (level === "critical" || level === "warning") return t.blocked;
  return t.muted;
}

export function windowLabel(windowKey, fallbackName) {
  if (windowKey === "5h") return "5-Hour Window";
  if (windowKey === "weekly") return "Weekly Window";
  if (windowKey === "daily") return "Daily Window";
  if (windowKey === "monthly") return "Monthly Window";
  if (windowKey === "plan") return "Plan Usage Limit";
  return fallbackName || windowKey || "Quota";
}

export function windowKeyFromMinutes(mins) {
  const n = Number(mins);
  if (!Number.isFinite(n) || n <= 0) return "other";
  if (n >= 240 && n <= 360) return "5h";
  if (n >= 1320 && n <= 1560) return "daily";
  if (n >= 9600 && n <= 10800) return "weekly";
  if (n >= 40000 && n <= 46000) return "monthly";
  if (n >= 1440 && n % 1440 === 0) return `${n / 1440}d`;
  if (n >= 60 && n % 60 === 0) return `${n / 60}h`;
  return `${n}m`;
}

// Who you are is hidden unless the person turns it on in Settings -> Privacy:
// account emails, account names and logins (account.name), remote machine names
// (often an IP or hostname) and the Tailscale address. The view sets this before
// each render.
let showEmails = false;
let knownMachines = [];
export function setShowEmails(on) {
  showEmails = Boolean(on);
}
export function identitiesShown() {
  return showEmails;
}
/** Machines in a stable order, so hidden ones keep their "Remote N" number. */
export function setKnownMachines(list) {
  knownMachines = (list || []).filter((m) => m && m !== "local" && m !== "*");
}

/** A machine as shown: "This computer", its name, or "Remote N" while identities are hidden. */
export function machineName(machine) {
  if (!machine || machine === "local") return "This computer";
  if (machine === "*") return "All machines";
  if (showEmails) return String(machine);
  let i = knownMachines.indexOf(machine);
  if (i < 0) {
    knownMachines.push(machine);
    i = knownMachines.length - 1;
  }
  return `Remote ${i + 1}`;
}

/**
 * Text from elsewhere (an error from a remote machine) as shown while identities are
 * hidden: machine names become "Remote N", and IP addresses, emails and home
 * folder names are masked.
 */
export function redactText(text, force = false) {
  let s = String(text ?? "");
  if ((!force && showEmails) || !s) return s;
  for (const m of [...knownMachines].sort((a, b) => b.length - a.length)) {
    if (!m) continue;
    const escaped = m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    s = s.replace(new RegExp(escaped, "gi"), `Remote ${knownMachines.indexOf(m) + 1}`);
  }
  return s
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>")
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "<ip>")
    .replace(/\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\b/gi, "<ip>")
    .replace(/(?<![:\w])(?:(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?|::(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})(?![\w]|:[0-9a-f])/gi, "<ip>")
    // Private-network host names (Tailscale MagicDNS, mDNS, LAN suffixes).
    .replace(/\b[\w-]+(?:\.[\w-]+)*\.(?:ts\.net|local|lan|internal|home\.arpa)\b/gi, "<host>")
    .replace(/\/(?:Users|home|var\/home)\/[^/\s"']+|\/root(?=\/|\b)/g, "~")
    .replace(/\b[A-Za-z]:\\(?:Users|Documents and Settings)\\[^\\\s"']+/gi, "~");
}

/** The part of an email before "@", or null when emails are hidden. */
export function emailHandle(email) {
  return showEmails && email ? String(email).split("@")[0] : null;
}

/** The account's email handle or name (login, full name), or null while hidden. */
export function accountIdentity(account, full = false) {
  if (!showEmails || !account) return null;
  if (account.email) return full ? String(account.email) : emailHandle(account.email);
  return account.name ? String(account.name) : null;
}

/**
 * The account as stored while identities are hidden: only its status label and
 * plan. Emails, names, logins, organization names and account ids are dropped.
 */
export function stripIdentity(account) {
  if (!account || typeof account !== "object") return account;
  return { label: account.label ?? null, plan: account.plan ?? null, email: null };
}

/** Drops the Tailscale IP from a stored health reading while identities are hidden. */
export function stripHealthIdentity(health) {
  if (!health || typeof health !== "object") return health;
  if (!health.tailscale || typeof health.tailscale !== "object" || !health.tailscale.ip) return health;
  return { ...health, tailscale: { ...health.tailscale, ip: null } };
}

export function formatAccountSummary(account) {
  if (!account) return "";
  const parts = [];
  const who = accountIdentity(account, true);
  if (who) parts.push(who);
  else if (account.label) parts.push(account.label);
  if (account.plan) parts.push(account.plan);
  return parts.join(" · ");
}

export function formatAccountTag(account) {
  if (!account) return "";
  const handle = accountIdentity(account);
  if (account.plan && handle) return `${account.plan} · ${handle}`;
  if (account.plan) return account.plan;
  if (handle) return handle;
  return account.label || "";
}

export function formatCreditsTag(providerId, credits) {
  if (!credits) return "";
  if (providerId === "antigravity" && typeof credits.remaining === "number") {
    return `${credits.remaining} cr`;
  }
  if (providerId === "codex" && credits.display && credits.display !== "0") {
    return `${credits.display} reset${credits.display === "1" ? "" : "s"}`;
  }
  if (providerId === "grok" && credits.sub && /on$/i.test(credits.sub)) {
    return "PAYG on";
  }
  if (providerId === "claude" && credits.sub && /on/i.test(credits.sub)) {
    return credits.sub;
  }
  if (providerId === "copilot" && credits.display && credits.display.includes("/")) {
    return `${credits.display} prem`;
  }
  if (providerId === "opencode" && credits.display && credits.display.startsWith("$")) {
    return credits.display;
  }
  if (providerId === "openrouter" && credits.display && credits.display !== "—") {
    return credits.display;
  }
  if ((providerId === "deepseek" || providerId === "kimi" || providerId === "openai-api" || providerId === "vercel-gateway") && credits.display) {
    return credits.display;
  }
  if (providerId === "cursor" && credits.display && credits.display.includes("/")) {
    return `${credits.display} req`;
  }
  if (providerId === "ollama" && credits.display && credits.display !== "0 GB") {
    return `${credits.display} VRAM`;
  }
  if (providerId === "lmstudio" && credits.display && credits.display !== "0") {
    return `${credits.display} loaded`;
  }
  return "";
}

export function computeDailyBurn(history, currentFrac, now = Date.now()) {
  if (!Array.isArray(history) || history.length === 0) return 0;
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const cutoff = startOfDay.getTime();

  const pts = history
    .filter((pt) => pt && typeof pt.at === "number" && typeof pt.rem === "number" && pt.at >= cutoff && pt.at <= now)
    .sort((a, b) => a.at - b.at);

  if (typeof currentFrac === "number" && Number.isFinite(currentFrac)) {
    const last = pts[pts.length - 1];
    if (!last || now - last.at > 1000) {
      pts.push({ at: now, rem: clampFraction(currentFrac) });
    }
  }
  if (pts.length < 2) return 0;

  let burned = 0;
  for (let i = 1; i < pts.length; i++) {
    const delta = clampFraction(pts[i - 1].rem) - clampFraction(pts[i].rem);
    if (delta > 0.002) burned += delta;
  }
  return Math.round(burned * 100);
}

export function buildSparkline(history, currentFrac, now = Date.now(), slotCount = 24) {
  const windowMs = slotCount * 3600 * 1000;
  const startMs = now - windowMs;
  const slotMs = windowMs / slotCount;
  const raw = Array.isArray(history) ? history : [];
  const points = raw
    .filter((pt) => pt && typeof pt.at === "number" && typeof pt.rem === "number" && pt.at <= now)
    .sort((a, b) => a.at - b.at);

  const buckets = Array.from({ length: slotCount }, () => null);
  let carry = null;
  for (const pt of points) {
    if (pt.at < startMs) {
      carry = clampFraction(pt.rem);
      continue;
    }
    const idx = Math.min(slotCount - 1, Math.max(0, Math.floor((pt.at - startMs) / slotMs)));
    buckets[idx] = clampFraction(pt.rem);
  }

  // Fill latest slot with current live reading.
  if (typeof currentFrac === "number" && Number.isFinite(currentFrac)) {
    buckets[slotCount - 1] = clampFraction(currentFrac);
  }

  let hasDataCount = 0;
  let lastKnown = carry;
  let minFrac = 1;
  let maxFrac = 0;
  const slots = buckets.map((val) => {
    if (val !== null) {
      lastKnown = val;
      hasDataCount++;
    }
    const effective = val !== null ? val : lastKnown;
    if (effective !== null) {
      if (effective < minFrac) minFrac = effective;
      if (effective > maxFrac) maxFrac = effective;
    }
    return {
      frac: effective,
      hasData: effective !== null,
      pct: effective !== null ? Math.round(effective * 100) : 0,
    };
  });

  return {
    slots,
    hasHistory: hasDataCount >= 2,
    sampleCount: points.length,
    minPct: Math.round(minFrac * 100),
    maxPct: Math.round(maxFrac * 100),
  };
}

export function formatTokensCompact(count) {
  const n = Number(count);
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(Math.round(n));
}

const WINDOW_DURATION_MS = {
  "5h": 5 * 3600 * 1000,
  daily: 24 * 3600 * 1000,
  weekly: 7 * 24 * 3600 * 1000,
  monthly: 30 * 24 * 3600 * 1000,
};

/**
 * Compares remaining quota against remaining time in a rolling window to compute
 * an expected-remaining pace marker (0..100%) and ahead/behind schedule status.
 */
export function computeWindowPace(windowKey, remainingFraction, resetMs, now = Date.now()) {
  const winMs = WINDOW_DURATION_MS[windowKey];
  if (!winMs || !resetMs || resetMs <= now) return null;
  const timeLeftMs = resetMs - now;
  if (timeLeftMs > winMs * 1.05) return null;

  const expectedRemaining = clampFraction(timeLeftMs / winMs);
  const actualRemaining = clampFraction(remainingFraction);
  const delta = actualRemaining - expectedRemaining;
  const expectedPct = Math.round(expectedRemaining * 100);
  const deltaPct = Math.round(delta * 100);

  let status = "steady";
  let label = "On pace";
  if (delta <= -0.15) {
    status = "fast";
    label = `Fast pace (${deltaPct}%)`;
  } else if (delta >= 0.15) {
    status = "ahead";
    label = `+${deltaPct}% headroom`;
  }

  return { expectedRemaining, expectedPct, deltaPct, status, label };
}

/** Daily allowance guidance for weekly windows ("~18%/day left"), or null when <12h remain. */
export function formatWeeklyAllowance(windowKey, remainingFraction, resetMs, now = Date.now()) {
  if (windowKey !== "weekly" || !resetMs || resetMs <= now) return null;
  const remMs = resetMs - now;
  if (remMs < 12 * 3600 * 1000 || remMs > 7.5 * 86400 * 1000) return null;
  const remPct = clampFraction(remainingFraction) * 100;
  if (remPct <= 0) return null;
  const perDay = Math.round(remPct / (remMs / 86400000));
  return perDay >= 1 ? `~${perDay}%/day left` : "<1%/day left";
}

/** Context window fill summary for an active agent session. */
export function formatContextFill(contextTokens, contextWindow) {
  const used = Number(contextTokens);
  const cap = Number(contextWindow);
  if (!Number.isFinite(used) || !Number.isFinite(cap) || used <= 0 || cap <= 0) return null;
  const frac = Math.max(0, Math.min(1, used / cap));
  const pct = Math.round(frac * 100);
  const level =
    pct >= QUOTA_ERROR_USED_PCT
      ? "critical"
      : pct >= QUOTA_ALERT_USED_PCT
        ? "warning"
        : "good";
  return {
    frac,
    pct,
    level,
    label: `Ctx ${pct}%`,
    detail: `${formatTokensCompact(used)} / ${formatTokensCompact(cap)}`,
  };
}

/** Remaining warmth of a provider prompt cache (e.g. Claude's 5-minute TTL), or null once cold. */
export function formatCacheWarmth(lastAtMs, ttlMs = 300000, now = Date.now()) {
  const at = Number(lastAtMs);
  const ttl = Number(ttlMs);
  if (!Number.isFinite(at) || !Number.isFinite(ttl) || at <= 0 || ttl <= 0) return null;
  const remainingMs = at + ttl - now;
  if (remainingMs <= 0) return null;
  const totalSec = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return {
    remainingMs,
    shortLabel: mins > 0 ? `${mins}m` : `${secs}s`,
    label: mins > 0 ? `cache ${mins}m ${String(secs).padStart(2, "0")}s` : `cache ${secs}s`,
  };
}

/** Compact RAM label from megabytes ("420 MB", "1.4 GB"), or null when absent. */
export function formatMemoryMb(rssMb) {
  const mb = Number(rssMb);
  if (!Number.isFinite(mb) || mb <= 0) return null;
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

/** True when a non-working agent tab holds >=300 MB RAM and has been idle >=15 min. */
export function isHeavyIdleAgent(agent, spend, now = Date.now()) {
  if (!agent || !spend) return false;
  if (agent.status === "working") return false;
  const mb = Number(spend.rssMb);
  if (!Number.isFinite(mb) || mb < 300) return false;
  const lastAt = Number(spend.lastAt);
  if (!Number.isFinite(lastAt) || lastAt <= 0) return false;
  return now - lastAt >= 15 * 60 * 1000;
}

/**
 * Normalizes up to `days` daily local-token buckets into 0..4 intensity cells
 * for the 30-day activity heatmap, plus active-day count, current streak, and peak day.
 */
export function buildActivityHeatmap(daily, days = 28) {
  if (!Array.isArray(daily) || daily.length === 0) return null;
  const slice = daily.slice(-days);
  let maxUsd = 0;
  let activeDays = 0;
  let peakDay = null;
  for (const d of slice) {
    const cost = Number(d?.costUsd || 0);
    const tok = Number(d?.tokens || 0);
    if (cost > 0 || tok > 0) activeDays++;
    if (cost > maxUsd) {
      maxUsd = cost;
      peakDay = d;
    }
  }
  if (activeDays === 0) return null;

  let streakDays = 0;
  for (let i = slice.length - 1; i >= 0; i--) {
    const d = slice[i];
    if ((Number(d?.costUsd || 0) > 0) || (Number(d?.tokens || 0) > 0)) streakDays++;
    else if (i < slice.length - 1) break;
  }

  const cells = slice.map((d) => {
    const cost = Number(d?.costUsd || 0);
    const tok = Number(d?.tokens || 0);
    let level = 0;
    if (cost > 0 || tok > 0) {
      const ratio = maxUsd > 0 ? cost / maxUsd : 1;
      if (ratio >= 0.75) level = 4;
      else if (ratio >= 0.45) level = 3;
      else if (ratio >= 0.18) level = 2;
      else level = 1;
    }
    const heightPct = cost > 0 && maxUsd > 0 ? Math.max(18, Math.round((cost / maxUsd) * 100)) : tok > 0 ? 18 : 0;
    return {
      date: String(d?.date || ""),
      costUsd: cost,
      tokens: tok,
      level,
      heightPct,
    };
  });

  return {
    cells,
    maxUsd: Math.round(maxUsd * 100) / 100,
    activeDays,
    streakDays,
    peakDay: peakDay ? { date: String(peakDay.date || ""), costUsd: Number(peakDay.costUsd || 0) } : null,
  };
}

/**
 * Evaluates daily and per-session API-equivalent spend caps.
 * Returns triggered alert descriptors [{ id, kind, title, body }].
 */
export function evaluateSpendAlerts({
  todayUsd = 0,
  dailyCapUsd = 0,
  dateKey = "",
  sessions = [],
  sessionCapUsd = 0,
}) {
  const alerts = [];
  if (dailyCapUsd > 0 && Number(todayUsd) >= dailyCapUsd && dateKey) {
    alerts.push({
      id: `spend::daily::${dateKey}::${dailyCapUsd}`,
      kind: "daily",
      title: `Daily spend reached $${Number(todayUsd).toFixed(2)}`,
      body: `Crossed your $${dailyCapUsd}/day API-equivalent spend alert threshold.`,
    });
  }
  if (sessionCapUsd > 0 && Array.isArray(sessions)) {
    for (const s of sessions) {
      const cost = Number(s?.costUsd || 0);
      if (!s?.address || cost < sessionCapUsd) continue;
      const label = s.name || "Agent tab";
      alerts.push({
        id: `spend::session::${s.address}::${sessionCapUsd}`,
        kind: "session",
        title: `${label} session hit $${cost.toFixed(2)}`,
        body: `Single-tab API-equivalent spend crossed your $${sessionCapUsd} cap.`,
      });
    }
  }
  return alerts;
}

/**
 * Optional Herdr window title suffix showing the tightest quota when low/always.
 * Returns null when off or healthy in "low" mode (restores Herdr's default title).
 */
export function windowTitleText({ mode, threshold, groups, majorIncident }) {
  if (mode !== "low" && mode !== "always") return null;
  const list = Array.isArray(groups) ? groups : [];
  let lowest = null;
  for (const g of list) {
    const frac = clampFraction(g?.summary?.maxFrac);
    if (!Number.isFinite(frac)) continue;
    if (!lowest || frac < lowest.frac) {
      lowest = { frac, name: g?.provider?.shortName || g?.provider?.code || "AI" };
    }
  }
  const isLow = lowest !== null && threshold > 0 && lowest.frac <= threshold;
  if (lowest !== null && (mode === "always" || isLow)) {
    return `Herdr · ${lowest.name} ${Math.round(lowest.frac * 100)}%`;
  }
  if (majorIncident) return "Herdr · Provider outage";
  return null;
}

/** What dismissing a switch suggestion is tied to: the account and its current reset. */
export function switchDismissToken(item) {
  return String(item?.snap?.nextResetMs || "none");
}

/** Healthy accounts to move to from `low`: another account of the same provider first, then the most quota. */
export function switchAlternatives(liveItems, low, max = 2) {
  if (!Array.isArray(liveItems) || !low) return [];
  return liveItems
    .filter(
      (x) =>
        x.entry.key !== low.entry.key &&
        x.snap &&
        clampFraction(x.snap.lowestRemaining) >= 0.5 &&
        !x.provider.optional,
    )
    .sort((a, b) => {
      const sameA = a.provider.id === low.provider.id ? 1 : 0;
      const sameB = b.provider.id === low.provider.id ? 1 : 0;
      if (sameA !== sameB) return sameB - sameA;
      return clampFraction(b.snap.lowestRemaining) - clampFraction(a.snap.lowestRemaining);
    })
    .slice(0, max);
}

/**
 * The lowest account at or below `threshold` with somewhere to switch to.
 * `dismissed` maps account keys to the switchDismissToken they were dismissed
 * at: those are skipped until their quota resets (the token changes).
 */
export function findSwitchSuggestion(liveItems, threshold = 0.2, dismissed = {}) {
  if (!Array.isArray(liveItems) || liveItems.length < 2 || !threshold || threshold <= 0) {
    return null;
  }
  const lowItems = liveItems
    .filter((x) => x.snap && clampFraction(x.snap.lowestRemaining) <= threshold)
    .filter((x) => dismissed?.[x.entry.key] !== switchDismissToken(x))
    .sort((a, b) => clampFraction(a.snap.lowestRemaining) - clampFraction(b.snap.lowestRemaining));
  for (const low of lowItems) {
    const alternatives = switchAlternatives(liveItems, low);
    if (alternatives.length) return { low, alternatives };
  }
  return null;
}

export function estimateBurnEta(history, currentRemaining, nextResetMs, now = Date.now()) {
  if (!Array.isArray(history) || history.length < 2) return null;
  const rem = clampFraction(currentRemaining);
  if (rem <= 0) return { label: "Depleted", etaMs: 0, willDepleteBeforeReset: true };

  // Walk backwards to find the earliest point in the current monotonic drop window (within 5h).
  const maxAgeMs = 5 * 3600 * 1000;
  let anchor = null;
  let prevRem = rem;
  for (let i = history.length - 1; i >= 0; i--) {
    const pt = history[i];
    if (!pt || typeof pt.at !== "number" || typeof pt.rem !== "number") continue;
    if (now - pt.at > maxAgeMs) break;
    // If quota increased meaningfully since that older point, a window reset occurred.
    if (pt.rem + 0.01 < prevRem) break;
    anchor = pt;
    prevRem = pt.rem;
  }

  if (!anchor) return null;
  const elapsedMs = now - anchor.at;
  const drop = anchor.rem - rem;
  // Require >= 4 min span and >= 2% consumed for a meaningful estimate.
  if (elapsedMs < 4 * 60 * 1000 || drop < 0.02) return null;

  const etaMs = (rem / drop) * elapsedMs;
  if (!Number.isFinite(etaMs) || etaMs <= 0 || etaMs > 24 * 3600 * 1000) return null;

  const resetInMs = nextResetMs && nextResetMs > now ? nextResetMs - now : null;
  const willDepleteBeforeReset = resetInMs !== null ? etaMs < resetInMs : false;
  return {
    etaMs,
    resetInMs,
    willDepleteBeforeReset,
    label: willDepleteBeforeReset
      ? `Empty in ~${formatDuration(etaMs)}, resets in ${formatDuration(resetInMs)}`
      : `~${formatDuration(etaMs)} at this pace`,
  };
}

/**
 * Forecast for a bar group: the provider runs out before reset only if every
 * live account does. Returns the longest-lasting account's ETA, or null.
 */
export function groupDepletionForecast(live, historyMap, now = Date.now()) {
  if (!Array.isArray(live) || live.length === 0) return null;
  let best = null;
  for (const { entry, snap } of live) {
    const pace = estimateBurnEta(historyMap?.[entry.key], snap?.lowestRemaining, snap?.nextResetMs, now);
    if (!pace || !pace.willDepleteBeforeReset || !(pace.etaMs > 0)) return null;
    if (!best || pace.etaMs > best.etaMs) best = pace;
  }
  return best;
}

/**
 * Which quota alert a refresh triggers: "low" when the remaining fraction
 * crosses down through the threshold, "reset" when an account that was low is
 * back to 90%+, otherwise null.
 */
export function quotaAlertTag(prevRemaining, nextRemaining, threshold) {
  if (!(threshold > 0)) return null;
  const prev = clampFraction(prevRemaining);
  const next = clampFraction(nextRemaining);
  if (prev > threshold && next <= threshold) return "low";
  if (prev <= threshold && next >= 0.9) return "reset";
  return null;
}

export function isMajorIncident(incident) {
  return incident?.indicator === "major" || incident?.indicator === "critical";
}

/**
 * Moves `id` to where `targetId` is: before it when moving left, after it when
 * moving right (the usual drag-to-reorder result). Returns a new array, or the
 * same order when either id is missing.
 */
export function reorderIds(ids, id, targetId) {
  const from = ids.indexOf(id);
  const to = ids.indexOf(targetId);
  if (from === -1 || to === -1 || from === to) return [...ids];
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/**
 * Drops quota history points older than `maxAgeMs` from every account, and
 * accounts left with none, so nothing outlives the rolling window.
 */
export function pruneHistoryMap(map, now = Date.now(), maxAgeMs = 26 * 3600 * 1000) {
  const out = {};
  for (const [key, list] of Object.entries(map || {})) {
    if (!Array.isArray(list)) continue;
    const kept = list.filter((pt) => pt && typeof pt.at === "number" && now - pt.at <= maxAgeMs);
    if (kept.length) out[key] = kept;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Usage-limit messages in an agent's terminal
// ---------------------------------------------------------------------------

/** Phrases agents print when a usage or rate limit stops them (not their prose about limits). */
const LIMIT_PATTERNS = [
  /usage limit (?:reached|hit)/i,
  /\b(?:5-hour|five-hour|session|weekly|opus|sonnet|daily|monthly)\s+limit reached/i,
  /you'?ve (?:hit|reached) your (?:usage |rate )?limit/i,
  /limit will reset/i,
  /\brate limit (?:reached|exceeded)/i,
  /\bquota exceeded/i,
  /\bresource[_ ]exhausted/i,
  /\bout of (?:credits|quota)\b/i,
];

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** "2h 5m", "4 days 2 hours", "45 minutes" → ms, or null. */
function parseRelative(text) {
  const m = text.match(/\b(?:in|after)\s+((?:\d+\s*(?:days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b[\s,]*(?:and\s+)?)+)/i);
  if (!m) return null;
  let ms = 0;
  for (const [, n, unit] of m[1].matchAll(/(\d+)\s*([a-z]+)/gi)) {
    const u = unit.toLowerCase();
    const k = u.startsWith("d") ? 86400e3 : u.startsWith("h") ? 3600e3 : u.startsWith("m") ? 60e3 : 1e3;
    ms += Number(n) * k;
  }
  return ms > 0 ? ms : null;
}

/** "3pm", "Mon 9am", "Dec 5, 9am", "Dec 5th, 2026 3:05 PM", "15:00" after a reset word → epoch ms, or null. */
function parseClock(text, now) {
  const at = text.match(/\b(?:resets?|reset at|try again at|available (?:again )?at)\b\s*(?:at\s+|on\s+)?([^()\n]{1,60})/i);
  if (!at) return null;
  const s = at[1].toLowerCase();
  const time = s.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/) || s.match(/\b(\d{1,2}):(\d{2})\b/);
  if (!time) return null;
  let hour = Number(time[1]);
  const minute = Number(time[2] || 0);
  if (time[3]) {
    if (hour === 12) hour = 0;
    if (time[3] === "pm") hour += 12;
  }
  if (hour > 23 || minute > 59) return null;
  const base = new Date(now);
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute, 0, 0);
  const dateText = s.slice(0, time.index) + " " + s.slice(time.index + time[0].length);
  const md =
    dateText.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/) ||
    dateText.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/);
  const wd = dateText.match(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/);
  if (md) {
    const [monTxt, dayTxt] = /\d/.test(md[1]) ? [md[2], md[1]] : [md[1], md[2]];
    const year = dateText.match(/\b(20\d\d)\b/);
    d.setFullYear(year ? Number(year[1]) : base.getFullYear(), MONTHS.indexOf(monTxt), Number(dayTxt));
    if (!year && d.getTime() < now - 86400e3) d.setFullYear(d.getFullYear() + 1);
  } else if (wd) {
    let add = (WEEKDAYS.indexOf(wd[1]) - d.getDay() + 7) % 7;
    if (add === 0 && d.getTime() <= now - 60e3) add = 7;
    d.setDate(d.getDate() + add);
  } else if (d.getTime() <= now - 60e3) {
    d.setDate(d.getDate() + 1);
  }
  return d.getTime();
}

/**
 * Looks at the bottom of an agent's screen for a usage-limit message. Only the
 * last `tailLines` non-empty lines count, so the agent quoting such a message
 * earlier in its conversation doesn't trigger it. Returns { resetAt }
 * (resetAt: epoch ms, or null when the message gives no time), or null.
 */
export function parseLimitNotice(screen, now = Date.now(), tailLines = 15) {
  const lines = String(screen || "")
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => l.trim());
  const tail = lines.slice(-tailLines);
  for (let i = tail.length - 1; i >= 0; i--) {
    if (!LIMIT_PATTERNS.some((re) => re.test(tail[i]))) continue;
    const text = tail.slice(i, i + 3).join(" ");
    const epoch = text.match(/\|(\d{10})\b/);
    const rel = parseRelative(text);
    const resetAt = epoch ? Number(epoch[1]) * 1000 : rel ? now + rel : parseClock(text, now);
    return { resetAt: resetAt || null };
  }
  return null;
}

/** How long a step backoff must have run before a manual refresh may try once. */
export const MANUAL_RETRY_AFTER_MS = 60_000;

/**
 * Whether a manual refresh may fetch despite a 429 backoff. A server's
 * Retry-After is honored as given. Our own 5m → 30m steps are a guess, so one
 * manual try is allowed per backoff, a minute after it began.
 */
export function manualRetryAllowed(backoff, now) {
  if (!backoff || !(backoff.untilMs > now)) return true;
  if (backoff.serverRetry || backoff.probed) return false;
  return Number.isFinite(backoff.sinceMs) && now - backoff.sinceMs >= MANUAL_RETRY_AFTER_MS;
}

/**
 * The backoff after a 429. A failed manual try keeps the running wait (it does
 * not step it up); a Retry-After replaces it.
 */
export function nextBackoff(prev, { retryAfterSec, probe = false, now, steps }) {
  const attempts = (prev?.attempts || 0) + 1;
  if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
    const waitSec = Math.max(1, Math.ceil(retryAfterSec));
    return { untilMs: now + waitSec * 1000, sinceMs: now, attempts, retryAfterSec: waitSec, serverRetry: true };
  }
  if (probe && prev && prev.untilMs > now) return { ...prev, probed: true };
  const waitSec = steps[Math.min(attempts - 1, steps.length - 1)] * 60;
  return { untilMs: now + waitSec * 1000, sinceMs: now, attempts, retryAfterSec: waitSec };
}
