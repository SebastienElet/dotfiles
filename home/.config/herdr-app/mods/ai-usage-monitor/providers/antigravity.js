import { clampFraction, formatPercent, parseResetTime } from "../format.js";
import { helperExitError, parseJsonPayload, runCli } from "./runtime.js";

const WINDOW_ORDER = { "5h": 0, daily: 1, weekly: 2, monthly: 3 };

const PROJECT_USAGE = `
def project(d):
    if d.get("status") not in (None, "SUCCESS"):
        return {"status": "ERROR"}
    data = d.get("command", {}).get("data", {})
    groups = []
    for group in (data.get("groups") or [])[:32]:
        if not isinstance(group, dict):
            continue
        buckets = []
        for b in (group.get("buckets") or [])[:32]:
            if not isinstance(b, dict):
                continue
            fraction = b.get("remaining_fraction")
            if type(fraction) not in (float, int) or not 0 <= fraction <= 1:
                continue
            buckets.append({"id": b.get("id")[:48] if isinstance(b.get("id"), str) else None,
                            "remaining_fraction": fraction,
                            "reset_time": b.get("reset_time") if isinstance(b.get("reset_time"), (int, float, str)) else None,
                            "window": b.get("window") if b.get("window") in ("5h", "hourly", "daily", "weekly", "monthly") else "other",
                            "disabled": b.get("disabled") is True})
        name = group.get("name")
        if buckets:
            groups.append({"name": name[:48] if isinstance(name, str) else None, "buckets": buckets})
    return {"command": {"data": {"groups": groups}}}
`;

const PROJECT_CREDITS = `
def project(d):
    value = d.get("command", {}).get("data", {}).get("remaining_credits")
    return {"command": {"data": {"remaining_credits": value if isinstance(value, (int, float)) and not isinstance(value, bool) else None}}}
`;

function isGeminiGroup(group) {
  if (typeof group?.name === "string" && /\bgemini\b/i.test(group.name)) return true;
  const buckets = Array.isArray(group?.buckets) ? group.buckets : [];
  return buckets.some((b) => typeof b?.id === "string" && /^gemini\b/i.test(b.id));
}

function normalizeUsage(usagePayload, creditsPayload, machine) {
  if (usagePayload?.status && usagePayload.status !== "SUCCESS") {
    throw new Error(usagePayload.error || `agy returned status ${usagePayload.status}`);
  }

  const data = usagePayload?.command?.data;
  if (!Array.isArray(data?.groups) || data.groups.length === 0) {
    throw new Error("Unexpected /usage response format from agy");
  }

  const geminiGroups = data.groups.filter(isGeminiGroup);
  const selectedGroups = geminiGroups.length > 0 ? geminiGroups : data.groups;

  let lowestRemaining = 1;
  let nextResetMs = null;
  const now = Date.now();

  const groups = selectedGroups.map((g, gi) => {
    const rawBuckets = Array.isArray(g.buckets) ? g.buckets : [];
    const enabledBuckets = rawBuckets.filter((b) => b?.disabled !== true);
    const activeBuckets = enabledBuckets.length > 0 ? enabledBuckets : rawBuckets;
    const buckets = activeBuckets
      .map((b, bi) => {
        const remainingFraction = clampFraction(b.remaining_fraction);
        const resetMs = parseResetTime(b.reset_time);
        if (remainingFraction < lowestRemaining) lowestRemaining = remainingFraction;
        if (resetMs && resetMs > now && (nextResetMs === null || resetMs < nextResetMs)) {
          nextResetMs = resetMs;
        }
        return {
          id: b.id || `${gi}-${bi}`,
          name: b.name || b.window || "Limit",
          window: b.window || "other",
          remainingFraction,
          resetMs,
          description: b.description || "",
          ...(b?.disabled === true ? { disabled: true } : {}),
        };
      })
      .sort((a, b) => (WINDOW_ORDER[a.window] ?? 99) - (WINDOW_ORDER[b.window] ?? 99));

    const groupLowest = buckets.reduce((min, b) => Math.min(min, b.remainingFraction), 1);

    return {
      id: g.name ? g.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") : `group-${gi}`,
      name: g.name || `Model Group ${gi + 1}`,
      description: g.description || "",
      lowestRemaining: groupLowest,
      buckets,
    };
  });

  let credits = null;
  const creditData = creditsPayload?.command?.data;
  if (creditData && typeof creditData.remaining_credits === "number") {
    credits = {
      label: "AI CREDITS",
      display: String(creditData.remaining_credits),
      sub: creditData.remaining_credits === 0 ? "Overage pool" : "Available balance",
      remaining: creditData.remaining_credits,
      upgradeUrl: creditData.upgrade_uri || null,
    };
  }

  return {
    providerId: "antigravity",
    machine: machine || null,
    account: null,
    fetchedAt: now,
    lowestRemaining,
    nextResetMs,
    summary: formatPercent(lowestRemaining),
    note: data.description || "",
    credits,
    groups,
  };
}

const CREDITS_BACKOFF_MS = 10 * 60 * 1000;
const creditsBackoff = new Map();
const lastCredits = new Map();

function isHttp429(result) {
  return Boolean(result) && result.code !== 0 && String(result.stderr || "").trim() === "HTTP 429";
}

export const antigravityProvider = {
  id: "antigravity",
  code: "AGY",
  name: "Antigravity",
  shortName: "Antigravity",
  subtitle: "Google AI Subscription",
  implemented: true,
  commandHint: 'agy -p "/usage" & "/credits"',
  launchCmd: ["agy"],
  async fetch({ exec, machine, profile }) {
    const env = { ...(profile?.env || {}) };
    if (profile?.configDir && !env.HOME) env.HOME = profile.configDir;

    const usage = await runCli(exec, machine, "agy", ["-p", "/usage", "--output-format", "json"], 30000, env, PROJECT_USAGE);
    if (usage.code !== 0) {
      if (isHttp429(usage)) {
        const err = new Error("Antigravity returned HTTP 429");
        err.rateLimited = true;
        throw err;
      }
      throw helperExitError(usage, "Antigravity usage");
    }
    const usagePayload = parseJsonPayload(usage.stdout, "agy");
    const snapshot = normalizeUsage(usagePayload, null, machine);

    // /credits has its own rate limit. A 429 there keeps the valid quota, records a
    // retry deadline for credits only and surfaces the rate limit on the snapshot.
    const key = `${machine || ""}\u0000${profile?.id || "default"}`;
    const now = Date.now();
    let creditsPayload = null;
    let creditsRateLimitedUntil = null;
    const backoff = creditsBackoff.get(key);
    if (backoff && backoff > now) {
      creditsRateLimitedUntil = backoff;
    } else {
      creditsBackoff.delete(key);
      const credits = await runCli(exec, machine, "agy", ["-p", "/credits", "--output-format", "json"], 15000, env, PROJECT_CREDITS).catch(() => null);
      if (credits?.code === 0) {
        try {
          creditsPayload = parseJsonPayload(credits.stdout, "agy");
          lastCredits.set(key, creditsPayload);
        } catch {
          // Credits are optional.
        }
      } else if (isHttp429(credits)) {
        creditsRateLimitedUntil = now + CREDITS_BACKOFF_MS;
        creditsBackoff.set(key, creditsRateLimitedUntil);
      }
    }
    if (creditsRateLimitedUntil && !creditsPayload) creditsPayload = lastCredits.get(key) || null;

    const snap = creditsPayload ? normalizeUsage(usagePayload, creditsPayload, machine) : snapshot;
    if (creditsRateLimitedUntil) {
      snap.creditsRateLimitedUntil = creditsRateLimitedUntil;
      snap.credits = snap.credits
        ? { ...snap.credits, sub: "Rate-limited (HTTP 429) - last known balance" }
        : { label: "AI CREDITS", display: "-", sub: "Rate-limited (HTTP 429)" };
    }
    snap.profileId = profile?.id || "default";
    if (profile?.label) snap.profileLabel = profile.label;
    return snap;
  },
};
