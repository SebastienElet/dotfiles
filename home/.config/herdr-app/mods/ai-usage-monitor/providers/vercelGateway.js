import { cleanProfileEnv } from "./accounts.js";
import { clampFraction } from "../format.js";
import { parseJsonPayload, runPython, SAFE_HTTP_PY, helperExitError, providerPayloadError } from "./runtime.js";

// Queries Vercel AI Gateway's official read-only GET /v1/credits endpoint using
// AI_GATEWAY_API_KEY (or ~/.vercel-ai/api_key).
const VERCEL_GW_FETCH_SCRIPT = `${SAFE_HTTP_PY}
ALLOWED_HOSTS = {"ai-gateway.vercel.sh"}

import json, os, re, sys, urllib.request, urllib.error

home = os.path.expanduser("~")
custom_cfg_dir = (os.environ.get("VERCEL_AI_CONFIG_DIR") or "").strip()
cfg_dir = os.path.expanduser(custom_cfg_dir) if custom_cfg_dir else os.path.join(home, ".vercel-ai")
explicit_token = len(sys.argv) > 1 and sys.argv[1] == "1"

api_key = (os.environ.get("AI_GATEWAY_API_KEY") or "").strip() if (explicit_token or not custom_cfg_dir) else ""
if not api_key and not explicit_token:
    for fname in ("api_key", "key", "token"):
        v = (read_small_file(os.path.join(cfg_dir, fname)) or "").strip()
        if v:
            api_key = v
            break

if not api_key:
    print(json.dumps({"ok": False, "error": "AI_GATEWAY_API_KEY not found (set env or ~/.vercel-ai/api_key)."}))
    sys.exit(0)

def _num_val(v):
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return v
    if isinstance(v, str) and re.fullmatch(r"-?\\d+(?:\\.\\d+)?", v.strip()) and len(v.strip()) <= 32:
        return v.strip()
    return None

# Only the fields normalizeVercelGateway() reads leave this host.
def project(d):
    if not isinstance(d, dict):
        return {}
    return {"balance": _num_val(d.get("balance")), "total_used": _num_val(d.get("total_used"))}

req = urllib.request.Request(
    "https://ai-gateway.vercel.sh/v1/credits",
    headers={
        "Authorization": f"Bearer {api_key}",
        "Accept": "application/json",
        "User-Agent": "ai-usage-monitor/1.0",
    },
)
try:
    with safe_urlopen(req, timeout=12) as resp:
        data = project(json.loads(resp.read().decode("utf-8")))
        print(json.dumps({"ok": True, "data": data}))
except urllib.error.HTTPError as e:
    if e.code == 429:
        print(json.dumps(http_failure("Vercel AI Gateway", e)))
        sys.exit(0)
    print(json.dumps({"ok": False, "error": f"Vercel AI Gateway returned HTTP {e.code}"}))
except Exception as e:
    print(json.dumps({"ok": False, "error": safe_error("Vercel AI Gateway", e)}))
`;

function normalizeVercelGateway(data, machine) {
  const now = Date.now();
  const balance = Number(data?.balance ?? 0);
  const totalUsed = Number(data?.total_used ?? 0);
  const total = balance + totalUsed;
  const frac = total > 0 ? clampFraction(balance / total) : clampFraction(balance / 10);
  const balStr = `$${balance.toFixed(2)}`;
  const usedStr = `$${totalUsed.toFixed(2)}`;

  return {
    providerId: "vercel-gateway",
    machine: machine || null,
    account: { label: null, email: null, plan: "AI Gateway" },
    fetchedAt: now,
    lowestRemaining: frac,
    nextResetMs: null,
    summary: balStr,
    note: "Read-only balance from Vercel AI Gateway's /v1/credits endpoint using AI_GATEWAY_API_KEY or ~/.vercel-ai/api_key.",
    credits: {
      label: "BALANCE",
      display: balStr,
      sub: `${usedStr} total used`,
    },
    groups: [
      {
        id: "vercel-gw-credits",
        name: "Vercel AI Gateway Credits",
        description: "Prepaid unified model gateway balance",
        lowestRemaining: frac,
        buckets: [
          {
            id: "vcl-balance",
            name: "Remaining Credits",
            window: "plan",
            remainingFraction: frac,
            resetMs: null,
            description: `${balStr} remaining · ${usedStr} spent`,
          },
        ],
      },
    ],
  };
}

export const vercelGatewayProvider = {
  id: "vercel-gateway",
  code: "VCL",
  name: "Vercel AI",
  shortName: "Vercel AI",
  subtitle: "Vercel AI Gateway Credits",
  optional: true,
  implemented: true,
  commandHint: "Vercel AI /v1/credits",
  launchCmd: null,
  async fetch({ exec, machine, profile }) {
    const env = { ...(profile?.env || {}) };
    if (profile?.configDir && !env.VERCEL_AI_CONFIG_DIR) {
      env.VERCEL_AI_CONFIG_DIR = profile.configDir;
    }

    const cleanedEnv = cleanProfileEnv(env, { provider: "vercel-gateway" }).env || {};
    const explicitToken = Object.hasOwn(cleanedEnv, "AI_GATEWAY_API_KEY");
    const res = await runPython(exec, machine, VERCEL_GW_FETCH_SCRIPT, [explicitToken ? "1" : "0"], 15000, env);
    if (res.code !== 0) {
      throw helperExitError(res, "Vercel AI Gateway");
    }
    const payload = parseJsonPayload(res.stdout, "vercel gateway credits");
    if (!payload.ok) {
      throw providerPayloadError(payload, "AI_GATEWAY_API_KEY not found");
    }
    const snap = normalizeVercelGateway(payload.data, machine);
    snap.profileId = profile?.id || "default";
    if (profile?.label) snap.profileLabel = profile.label;
    return snap;
  },
};
