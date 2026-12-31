import { cleanProfileEnv } from "./accounts.js";
import { clampFraction, formatPercent, parseResetTime } from "../format.js";
import { parseJsonPayload, runPython, SAFE_HTTP_PY, helperExitError, providerPayloadError } from "./runtime.js";

// Queries Z.ai / Zhipu GLM Coding Plan's official read-only quota endpoint
// using ZAI_API_KEY / ZHIPU_API_KEY (or ~/.zai/api_key).
const ZAI_FETCH_SCRIPT = `${SAFE_HTTP_PY}
ALLOWED_HOSTS = {"api.z.ai", "open.bigmodel.cn"}

import json, os, sys, urllib.request, urllib.error

home = os.path.expanduser("~")
custom_cfg_dir = (os.environ.get("ZAI_CONFIG_DIR") or "").strip()
cfg_dir = os.path.expanduser(custom_cfg_dir) if custom_cfg_dir else os.path.join(home, ".zai")
explicit_token = len(sys.argv) > 1 and sys.argv[1] == "1"

api_key = (os.environ.get("ZAI_API_KEY") or os.environ.get("ZHIPU_API_KEY") or "").strip() if (explicit_token or not custom_cfg_dir) else ""
if not api_key and not explicit_token:
    for fname in ("api_key", "key", "token"):
        v = (read_small_file(os.path.join(cfg_dir, fname)) or "").strip()
        if v:
            api_key = v
            break

if not api_key:
    print(json.dumps({"ok": False, "error": "ZAI_API_KEY not found (set env or ~/.zai/api_key)."}))
    sys.exit(0)

def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None

def _str(v, n=64):
    return v[:n] if isinstance(v, str) else None

def _ts(v):
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return v
    return _str(v, 64)

# Only the fields normalizeZai() reads leave this host.
def project(d):
    if not isinstance(d, dict):
        return {}
    limits = []
    for l in (d.get("limits") if isinstance(d.get("limits"), list) else [])[:32]:
        if not isinstance(l, dict):
            continue
        limits.append({
            "type": _str(l.get("type"), 64),
            "percentage": _num(l.get("percentage")),
            "usage": _num(l.get("usage")),
            "remaining": _num(l.get("remaining")),
            "currentValue": _num(l.get("currentValue")),
            "unit": _num(l.get("unit")),
            "number": _num(l.get("number")),
            "nextResetTime": _ts(l.get("nextResetTime")),
            "resetTime": _ts(l.get("resetTime")),
        })
    return {
        "level": _str(d.get("level"), 64),
        "planName": _str(d.get("planName"), 64),
        "limits": limits,
    }

# One region per key: set ZAI_REGION=cn for a China-region key. No fallback to the
# other region, so the key is only ever sent to the endpoint you chose.
urls = [pick_region("ZAI", {"global": "https://api.z.ai", "cn": "https://open.bigmodel.cn"}, "/api/monitor/usage/quota/limit")]

last_err = "Z.ai quota API failed"
for url in urls:
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
            "User-Agent": "ai-usage-monitor/1.0",
        },
    )
    try:
        with safe_urlopen(req, timeout=12) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            if body.get("success") is not False and isinstance(body.get("data") or body, dict) and (body.get("success") is True or isinstance(body.get("data"), dict)):
                print(json.dumps({"ok": True, "data": project(body.get("data") or body)}))
                sys.exit(0)
    except urllib.error.HTTPError as e:
        if e.code == 429:
            print(json.dumps(http_failure("Z.ai API", e)))
            sys.exit(0)
        last_err = f"Z.ai API returned HTTP {e.code}" + (f" (key for the other region? set ZAI_REGION)" if e.code in (401, 403) else "")
    except Exception as e:
        last_err = safe_error("Z.ai API", e)

print(json.dumps({"ok": False, "error": last_err}))
`;

export function normalizeZai(data, machine) {
  const now = Date.now();
  const limits = Array.isArray(data?.limits) ? data.limits : [];
  const plan = data?.level || data?.planName || "GLM Coding";
  const buckets = [];
  let lowestRemaining = 1;
  let nextResetMs = null;

  for (let i = 0; i < limits.length; i++) {
    const l = limits[i];
    if (!l || typeof l !== "object") continue;
    // Only windows with a real counter count: a window with no finite percentage
    // and no usable numerator/denominator is skipped instead of reading as 100%.
    let remFrac = null;
    if (typeof l.percentage === "number" && Number.isFinite(l.percentage)) {
      remFrac = clampFraction(1 - l.percentage / 100);
    } else if (
      typeof l.usage === "number" && Number.isFinite(l.usage) && l.usage > 0 &&
      typeof l.remaining === "number" && Number.isFinite(l.remaining)
    ) {
      remFrac = clampFraction(l.remaining / l.usage);
    } else if (
      typeof l.usage === "number" && Number.isFinite(l.usage) && l.usage > 0 &&
      typeof l.currentValue === "number" && Number.isFinite(l.currentValue)
    ) {
      remFrac = clampFraction(1 - l.currentValue / l.usage);
    }
    if (remFrac === null || !Number.isFinite(remFrac)) continue;
    const resetMs = parseResetTime(l.nextResetTime || l.resetTime);
    if (remFrac < lowestRemaining) lowestRemaining = remFrac;
    if (resetMs && resetMs > now && (nextResetMs === null || resetMs < nextResetMs)) {
      nextResetMs = resetMs;
    }

    const typeLabel =
      l.type === "TOKENS_LIMIT"
        ? "Token Quota"
        : l.type === "TIME_LIMIT"
          ? "MCP / Tool Calls"
          : l.type || `Limit ${i + 1}`;
    const winKey = l.unit === 3 && l.number === 5 ? "5h" : l.unit === 6 ? "weekly" : "plan";

    buckets.push({
      id: `zai-${i}`,
      name: typeLabel,
      window: winKey,
      remainingFraction: remFrac,
      resetMs: resetMs && resetMs > now ? resetMs : null,
      description:
        typeof l.currentValue === "number" && typeof l.usage === "number"
          ? `${l.currentValue} / ${l.usage} used`
          : "",
    });
  }

  if (buckets.length === 0) {
    throw new Error("No Z.ai quota windows returned for this API key.");
  }

  return {
    providerId: "zai",
    machine: machine || null,
    account: { label: null, email: null, plan: String(plan) },
    fetchedAt: now,
    lowestRemaining,
    nextResetMs,
    summary: formatPercent(lowestRemaining),
    note: "Read-only query to Z.ai / Zhipu GLM Coding Plan /api/monitor/usage/quota/limit using ZAI_API_KEY or ~/.zai/api_key.",
    credits: { label: "PLAN", display: String(plan), sub: "Z.ai GLM Coding Plan" },
    groups: [
      {
        id: "zai-coding",
        name: `Z.ai ${plan}`,
        description: "GLM Coding Plan rolling quota windows",
        lowestRemaining,
        buckets,
      },
    ],
  };
}

export const zaiProvider = {
  id: "zai",
  code: "ZAI",
  name: "Z.ai (GLM)",
  shortName: "Z.ai",
  subtitle: "GLM Coding Plan",
  optional: true,
  implemented: true,
  commandHint: "Z.ai /api/monitor/usage/quota/limit",
  launchCmd: null,
  async fetch({ exec, machine, profile }) {
    const env = { ...(profile?.env || {}) };
    if (profile?.configDir && !env.ZAI_CONFIG_DIR) {
      env.ZAI_CONFIG_DIR = profile.configDir;
    }

    const cleanedEnv = cleanProfileEnv(env, { provider: "zai" }).env || {};
    const explicitToken = ["ZAI_API_KEY", "ZHIPU_API_KEY"].some((key) => Object.hasOwn(cleanedEnv, key));
    const res = await runPython(exec, machine, ZAI_FETCH_SCRIPT, [explicitToken ? "1" : "0"], 15000, env);
    if (res.code !== 0) {
      throw helperExitError(res, "Z.ai");
    }
    const payload = parseJsonPayload(res.stdout, "z.ai quota");
    if (!payload.ok) {
      throw providerPayloadError(payload, "Z.ai API key not found");
    }
    const snap = normalizeZai(payload.data, machine);
    snap.profileId = profile?.id || "default";
    if (profile?.label) snap.profileLabel = profile.label;
    return snap;
  },
};
