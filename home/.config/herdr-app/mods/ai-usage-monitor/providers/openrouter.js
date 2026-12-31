import { cleanProfileEnv } from "./accounts.js";
import { clampFraction, formatPercent } from "../format.js";
import { parseJsonPayload, runPython, SAFE_HTTP_PY } from "./runtime.js";
import { helperExitError, providerPayloadError } from "./runtime.js";

// Queries OpenRouter's read-only /api/v1/credits and /api/v1/auth/key endpoints.
// Discovers OPENROUTER_API_KEY from env or ~/.openrouter/api_key (or profile configDir).
const OPENROUTER_FETCH_SCRIPT = `${SAFE_HTTP_PY}
ALLOWED_HOSTS = {"openrouter.ai"}

import json, os, sys, urllib.request, urllib.error

home = os.path.expanduser("~")
custom_cfg_dir = (os.environ.get("OPENROUTER_CONFIG_DIR") or "").strip()
cfg_dir = os.path.expanduser(custom_cfg_dir) if custom_cfg_dir else os.path.join(home, ".openrouter")
explicit_token = len(sys.argv) > 2 and sys.argv[2] == "1"

api_key = (os.environ.get("OPENROUTER_API_KEY") or "").strip() if (explicit_token or not custom_cfg_dir) else ""
if not api_key and not explicit_token:
    for fname in ("api_key", "key", "token"):
        v = (read_small_file(os.path.join(cfg_dir, fname)) or "").strip()
        if v:
            api_key = v
            break

if not api_key:
    print(json.dumps({"ok": False, "error": "OPENROUTER_API_KEY not found (set env or ~/.openrouter/api_key)."}))
    sys.exit(0)

def get_json(url):
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
            "User-Agent": "ai-usage-monitor/1.0",
        },
    )
    with safe_urlopen(req, timeout=12) as resp:
        return json.loads(resp.read().decode("utf-8"))

def describe(e):
    if isinstance(e, urllib.error.HTTPError):
        if e.code in (401, 403):
            return f"OpenRouter rejected the API key (HTTP {e.code})"
        return f"OpenRouter API error (HTTP {e.code})"
    if isinstance(e, ValueError):
        return "OpenRouter request refused: not an approved HTTPS endpoint or invalid response"
    return "Couldn't reach the OpenRouter API (network error)"

credits_data = None
key_data = None
err = None
try:
    credits_data = get_json("https://openrouter.ai/api/v1/credits").get("data")
except Exception as e:
    if isinstance(e, urllib.error.HTTPError) and e.code == 429:
        print(json.dumps(http_failure("OpenRouter API", e)))
        sys.exit(0)
    err = describe(e)

try:
    key_data = get_json("https://openrouter.ai/api/v1/auth/key").get("data")
except Exception as e:
    if isinstance(e, urllib.error.HTTPError) and e.code == 429:
        print(json.dumps(http_failure("OpenRouter API", e)))
        sys.exit(0)
    if not credits_data:
        err = describe(e)

if not credits_data and not key_data:
    print(json.dumps({"ok": False, "error": err or "OpenRouter API request failed"}))
    sys.exit(0)

include_identity = len(sys.argv) > 1 and sys.argv[1] == "1"

def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None

# Only the fields normalizeOpenRouter() reads leave this host.
credits_out = None
if isinstance(credits_data, dict):
    credits_out = {"total_credits": _num(credits_data.get("total_credits")), "total_usage": _num(credits_data.get("total_usage"))}
key_out = None
if isinstance(key_data, dict):
    key_out = {"limit": _num(key_data.get("limit")), "usage": _num(key_data.get("usage")), "is_free_tier": key_data.get("is_free_tier") is True}
    if include_identity and isinstance(key_data.get("label"), str):
        key_out["label"] = key_data["label"][:120]

print(json.dumps({"ok": True, "credits": credits_out, "key": key_out}))
`;

function fmtUsd(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return "$0.00";
  return `$${n.toFixed(2)}`;
}

function normalizeOpenRouter(payload, machine) {
  const now = Date.now();
  const c = payload.credits || {};
  const k = payload.key || {};

  const buckets = [];
  let lowestRemaining = 1;
  let balanceStr = "—";
  let balanceSub = "OpenRouter API";

  const totalCredits = typeof c.total_credits === "number" ? c.total_credits : null;
  const totalUsage = typeof c.total_usage === "number" ? c.total_usage : null;
  if (totalCredits !== null && totalUsage !== null) {
    const remaining = Math.max(0, totalCredits - totalUsage);
    const frac = totalCredits > 0 ? clampFraction(remaining / totalCredits) : 0;
    lowestRemaining = Math.min(lowestRemaining, frac);
    balanceStr = fmtUsd(remaining);
    balanceSub = `${fmtUsd(totalUsage)} used of ${fmtUsd(totalCredits)}`;
    buckets.push({
      id: "or-credits",
      name: "Account Credit Balance",
      window: "plan",
      remainingFraction: frac,
      resetMs: null,
      description: `${fmtUsd(remaining)} remaining`,
    });
  }

  if (typeof k.limit === "number" && k.limit > 0 && typeof k.usage === "number") {
    const keyRem = Math.max(0, k.limit - k.usage);
    const keyFrac = clampFraction(keyRem / k.limit);
    lowestRemaining = Math.min(lowestRemaining, keyFrac);
    if (balanceStr === "—") {
      balanceStr = fmtUsd(keyRem);
      balanceSub = `Key limit ${fmtUsd(k.limit)}`;
    }
    buckets.push({
      id: "or-key-limit",
      name: "API Key Limit",
      window: "monthly",
      remainingFraction: keyFrac,
      resetMs: null,
      description: `${fmtUsd(k.usage)} / ${fmtUsd(k.limit)} used`,
    });
  }

  if (buckets.length === 0) {
    // Free tier or unlimited key without credit balance.
    const used = typeof k.usage === "number" ? fmtUsd(k.usage) : "$0.00";
    balanceStr = k.is_free_tier ? "Free" : used;
    balanceSub = k.is_free_tier ? "Free tier key" : "Total spend (no cap)";
    buckets.push({
      id: "or-usage",
      name: "API Spend",
      window: "plan",
      remainingFraction: 1,
      resetMs: null,
      description: `${used} spent`,
    });
  }

  return {
    providerId: "openrouter",
    machine: machine || null,
    account: {
      label: null,
      name: k.label || null,
      email: null,
      plan: k.is_free_tier ? "Free Tier" : "API Credits",
    },
    fetchedAt: now,
    lowestRemaining,
    nextResetMs: null,
    summary: totalCredits !== null ? balanceStr : formatPercent(lowestRemaining),
    note: "Read-only balance from OpenRouter's /api/v1/credits and /api/v1/auth/key endpoints using OPENROUTER_API_KEY or ~/.openrouter/api_key.",
    credits: {
      label: "BALANCE",
      display: balanceStr,
      sub: balanceSub,
    },
    groups: [
      {
        id: "openrouter-credits",
        name: "OpenRouter Balance",
        description: "Prepaid API credit pool",
        lowestRemaining,
        buckets,
      },
    ],
  };
}

export const openrouterProvider = {
  id: "openrouter",
  code: "OR",
  name: "OpenRouter",
  shortName: "OpenRouter",
  subtitle: "API Credit Balance",
  optional: true,
  implemented: true,
  commandHint: "OpenRouter /api/v1/credits",
  launchCmd: null,
  async fetch({ exec, machine, profile, includeIdentity = false }) {
    const env = { ...(profile?.env || {}) };
    if (profile?.configDir && !env.OPENROUTER_CONFIG_DIR) {
      env.OPENROUTER_CONFIG_DIR = profile.configDir;
    }

    const cleanedEnv = cleanProfileEnv(env, { provider: "openrouter" }).env || {};
    const explicitToken = Object.hasOwn(cleanedEnv, "OPENROUTER_API_KEY");
    const res = await runPython(exec, machine, OPENROUTER_FETCH_SCRIPT, [includeIdentity ? "1" : "0", explicitToken ? "1" : "0"], 20000, env);
    if (res.code !== 0) throw helperExitError(res, "OpenRouter");
    const payload = parseJsonPayload(res.stdout, "openrouter credits");
    if (!payload.ok) {
      throw providerPayloadError(payload, "OpenRouter API key not found");
    }
    const snap = normalizeOpenRouter(payload, machine);
    snap.profileId = profile?.id || "default";
    if (profile?.label) snap.profileLabel = profile.label;
    return snap;
  },
};
