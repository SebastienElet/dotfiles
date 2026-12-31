import { clampFraction, formatPercent, parseResetTime } from "../format.js";
import { helperExitError, parseJsonPayload, runCli } from "./runtime.js";

const PROJECT_USAGE = `
def project(d):
    if d.get("status") not in (None, "ok"):
        return {"status": "error"}
    used = d.get("usedPercent")
    if type(used) not in (float, int) or not 0 <= used <= 100:
        return {"status": "error"}
    payg = d.get("payAsYouGo")
    return {
        "usedPercent": used,
        "resetsAt": d.get("resetsAt") if isinstance(d.get("resetsAt"), (str, int, float)) else None,
        "plan": d.get("plan")[:48] if isinstance(d.get("plan"), str) else "Grok",
        "period": d.get("period") if d.get("period") in ("5h", "daily", "weekly", "monthly", "plan") else ("plan" if d.get("period") is None else "other"),
        "payAsYouGo": {"mode": "enabled" if isinstance(payg, dict) and payg.get("mode") == "enabled" else "disabled"},
    }
`;

const PROJECT_IDENTITY = `
def project(d):
    user = d.get("userInfo")
    return {"userInfo": {k: user[k][:128] for k in ("firstName", "lastName", "email")
                         if isinstance(user.get(k), str)} if isinstance(user, dict) else None}
`;

function normalizeGrok(usagePayload, whoamiPayload, machine) {
  if (usagePayload?.status && usagePayload.status !== "ok") {
    throw new Error(usagePayload.error || `grok usage returned status ${usagePayload.status}`);
  }

  const now = Date.now();
  const usedPct = usagePayload?.usedPercent;
  if (!Number.isFinite(usedPct) || usedPct < 0 || usedPct > 100) throw new Error("Grok returned invalid usage");
  const remainingFraction = clampFraction(1 - usedPct / 100);
  const resetMs = parseResetTime(usagePayload?.resetsAt);
  const plan = usagePayload?.plan || "Grok";
  const period = usagePayload?.period || "plan";
  const paygMode = usagePayload?.payAsYouGo?.mode || "disabled";

  const userInfo = whoamiPayload?.userInfo || null;
  const fullName = [userInfo?.firstName, userInfo?.lastName].filter(Boolean).join(" ").trim();
  const account = {
    email: userInfo?.email || null,
    label: null,
    name: fullName || null,
    plan,
  };

  const groups = [
    {
      id: "grok-plan",
      name: `${plan} Plan`,
      description: usagePayload?.partialFailure
        ? `Partial data: ${usagePayload.partialFailure}`
        : `Grok Build subscription quota`,
      lowestRemaining: remainingFraction,
      buckets: [
        {
          id: "grok-primary",
          name: period === "plan" ? "Plan Usage Limit" : `${period} Usage Limit`,
          window: period,
          remainingFraction,
          resetMs,
          description: "",
        },
      ],
    },
  ];

  const credits = {
    label: "PLAN & PAYG",
    display: plan,
    sub: paygMode === "enabled" ? "Pay-as-you-go on" : "Pay-as-you-go off",
  };

  return {
    providerId: "grok",
    machine: machine || null,
    account,
    fetchedAt: now,
    lowestRemaining: remainingFraction,
    nextResetMs: resetMs && resetMs > now ? resetMs : null,
    summary: formatPercent(remainingFraction),
    note: whoamiPayload
      ? "Fetched directly from `grok usage --json` and `grok whoami --format json` without starting an agent turn."
      : "Fetched directly from `grok usage --json` without starting an agent turn.",
    credits,
    groups,
  };
}

export const grokProvider = {
  id: "grok",
  code: "GRK",
  name: "Grok",
  shortName: "Grok",
  subtitle: "xAI / Grok Build",
  optional: true,
  implemented: true,
  commandHint: "grok usage --json & whoami",
  launchCmd: ["grok"],
  async fetch({ exec, machine, profile, includeIdentity = false }) {
    const env = { ...(profile?.env || {}) };
    if (profile?.configDir && !env.HOME) env.HOME = profile.configDir;

    const [usageRes, whoamiRes] = await Promise.allSettled([
      runCli(exec, machine, "grok", ["usage", "--json"], 25000, env, PROJECT_USAGE),
      includeIdentity
        ? runCli(exec, machine, "grok", ["whoami", "--format", "json"], 15000, env, PROJECT_IDENTITY)
        : Promise.resolve(null),
    ]);

    if (usageRes.status === "rejected") {
      throw new Error("Could not start Grok usage helper");
    }
    if (usageRes.value.code !== 0) {
      if (usageRes.value.stderr?.trim() === "HTTP 429") {
        const err = new Error("Grok returned HTTP 429");
        err.rateLimited = true;
        throw err;
      }
      throw helperExitError(usageRes.value, "Grok usage");
    }

    const usagePayload = parseJsonPayload(usageRes.value.stdout, "grok usage");

    let whoamiPayload = null;
    if (includeIdentity && whoamiRes.status === "fulfilled" && whoamiRes.value?.code === 0) {
      try {
        whoamiPayload = parseJsonPayload(whoamiRes.value.stdout, "grok whoami");
      } catch {
        whoamiPayload = null;
      }
    }

    const snap = normalizeGrok(usagePayload, whoamiPayload, machine);
    snap.profileId = profile?.id || "default";
    if (profile?.label) snap.profileLabel = profile.label;
    return snap;
  },
};
