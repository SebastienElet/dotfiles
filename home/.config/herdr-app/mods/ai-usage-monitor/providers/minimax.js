import { cleanProfileEnv } from "./accounts.js";
import { clampFraction, formatPercent, parseResetTime } from "../format.js";
import { parseJsonPayload, runPython, SAFE_HTTP_PY, helperExitError, providerPayloadError } from "./runtime.js";

// Queries MiniMax Coding Plan's official read-only /v1/api/openplatform/coding_plan/remains
// endpoint using MINIMAX_API_KEY (or ~/.minimax/api_key).
const MINIMAX_FETCH_SCRIPT = `${SAFE_HTTP_PY}
ALLOWED_HOSTS = {"api.minimax.io", "www.minimaxi.com"}

import json, os, sys, urllib.request, urllib.error

home = os.path.expanduser("~")
custom_cfg_dir = (os.environ.get("MINIMAX_CONFIG_DIR") or "").strip()
cfg_dir = os.path.expanduser(custom_cfg_dir) if custom_cfg_dir else os.path.join(home, ".minimax")
explicit_token = len(sys.argv) > 1 and sys.argv[1] == "1"

api_key = (os.environ.get("MINIMAX_API_KEY") or "").strip() if (explicit_token or not custom_cfg_dir) else ""
if not api_key and not explicit_token:
    for fname in ("api_key", "key", "token"):
        v = (read_small_file(os.path.join(cfg_dir, fname)) or "").strip()
        if v:
            api_key = v
            break

if not api_key:
    print(json.dumps({"ok": False, "error": "MINIMAX_API_KEY not found (set env or ~/.minimax/api_key)."}))
    sys.exit(0)

def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None

def _str(v, n=64):
    return v[:n] if isinstance(v, str) else None

def _ts(v):
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return v
    return _str(v, 64)

# Only the fields normalizeMiniMax() reads leave this host.
def project(d):
    if not isinstance(d, dict):
        return {}
    rows = []
    for r in (d.get("model_remains") if isinstance(d.get("model_remains"), list) else [])[:32]:
        if not isinstance(r, dict):
            continue
        rows.append({
            "model_name": _str(r.get("model_name"), 64),
            "current_interval_total_count": _num(r.get("current_interval_total_count")),
            "current_interval_usage_count": _num(r.get("current_interval_usage_count")),
            "end_time": _ts(r.get("end_time")),
            "remains_time": _num(r.get("remains_time")),
        })
    return {"model_remains": rows}

# One region per key: set MINIMAX_REGION=cn for a China-region key. No fallback to the
# other region, so the key is only ever sent to the endpoint you chose.
urls = [pick_region("MINIMAX", {"global": "https://api.minimax.io", "cn": "https://www.minimaxi.com"}, "/v1/api/openplatform/coding_plan/remains")]

last_err = "MiniMax Coding Plan API failed"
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
            if body.get("model_remains") or (body.get("base_resp") or {}).get("status_code") == 0:
                print(json.dumps({"ok": True, "data": project(body)}))
                sys.exit(0)
            code = (body.get("base_resp") or {}).get("status_code")
            last_err = "MiniMax API returned an error" + (" (code " + str(code) + ")" if isinstance(code, int) else "")
    except urllib.error.HTTPError as e:
        if e.code == 429:
            print(json.dumps(http_failure("MiniMax API", e)))
            sys.exit(0)
        last_err = f"MiniMax API returned HTTP {e.code}" + (f" (key for the other region? set MINIMAX_REGION)" if e.code in (401, 403) else "")
    except Exception as e:
        last_err = safe_error("MiniMax API", e)

print(json.dumps({"ok": False, "error": last_err}))
`;

function normalizeMiniMax(data, machine) {
  const now = Date.now();
  const rows = Array.isArray(data?.model_remains) ? data.model_remains : [];
  const buckets = [];
  let lowestRemaining = 1;
  let nextResetMs = null;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || typeof r !== "object") continue;
    const total = Number(r.current_interval_total_count ?? 0);
    const usedOrRem = Number(r.current_interval_usage_count ?? 0);
    // MiniMax reports remaining count in current_interval_usage_count on coding plans when <= total.
    const remFrac =
      total > 0 ? clampFraction(usedOrRem / total) : 1;
    const resetMs =
      parseResetTime(r.end_time) ||
      (typeof r.remains_time === "number" && r.remains_time > 0 ? now + r.remains_time : null);

    if (remFrac < lowestRemaining) lowestRemaining = remFrac;
    if (resetMs && resetMs > now && (nextResetMs === null || resetMs < nextResetMs)) {
      nextResetMs = resetMs;
    }

    buckets.push({
      id: `mmx-${i}`,
      name: r.model_name || `Model Pool ${i + 1}`,
      window: "5h",
      remainingFraction: remFrac,
      resetMs: resetMs && resetMs > now ? resetMs : null,
      description: total > 0 ? `${usedOrRem} / ${total} remaining` : "",
    });
  }

  if (buckets.length === 0) {
    throw new Error("No MiniMax Coding Plan quota windows found.");
  }

  return {
    providerId: "minimax",
    machine: machine || null,
    account: { label: null, email: null, plan: "Coding Plan" },
    fetchedAt: now,
    lowestRemaining,
    nextResetMs,
    summary: formatPercent(lowestRemaining),
    note: "Read-only query to MiniMax Coding Plan /v1/api/openplatform/coding_plan/remains using MINIMAX_API_KEY or ~/.minimax/api_key.",
    credits: { label: "PLAN", display: "Coding", sub: "MiniMax rolling window" },
    groups: [
      {
        id: "minimax-coding",
        name: "MiniMax Coding Plan",
        description: "Rolling interval allowances",
        lowestRemaining,
        buckets,
      },
    ],
  };
}

export const minimaxProvider = {
  id: "minimax",
  code: "MMX",
  name: "MiniMax",
  shortName: "MiniMax",
  subtitle: "MiniMax Coding Plan",
  optional: true,
  implemented: true,
  commandHint: "MiniMax coding_plan/remains",
  launchCmd: null,
  async fetch({ exec, machine, profile }) {
    const env = { ...(profile?.env || {}) };
    if (profile?.configDir && !env.MINIMAX_CONFIG_DIR) {
      env.MINIMAX_CONFIG_DIR = profile.configDir;
    }

    const cleanedEnv = cleanProfileEnv(env, { provider: "minimax" }).env || {};
    const explicitToken = Object.hasOwn(cleanedEnv, "MINIMAX_API_KEY");
    const res = await runPython(exec, machine, MINIMAX_FETCH_SCRIPT, [explicitToken ? "1" : "0"], 15000, env);
    if (res.code !== 0) {
      throw helperExitError(res, "MiniMax");
    }
    const payload = parseJsonPayload(res.stdout, "minimax quota");
    if (!payload.ok) {
      throw providerPayloadError(payload, "MiniMax API key not found");
    }
    const snap = normalizeMiniMax(payload.data, machine);
    snap.profileId = profile?.id || "default";
    if (profile?.label) snap.profileLabel = profile.label;
    return snap;
  },
};
