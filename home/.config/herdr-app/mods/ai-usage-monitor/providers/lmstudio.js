import { clampFraction, formatPercent } from "../format.js";
import { parseJsonPayload, runPython, helperExitError } from "./runtime.js";

// Queries local LM Studio server (default http://127.0.0.1:1234/api/v0/models)
// to report loaded local models, quantization, and context lengths.
const LMSTUDIO_FETCH_SCRIPT = `
import json, os, sys, urllib.parse, urllib.request

host = (os.environ.get("LMSTUDIO_HOST") or "http://127.0.0.1:1234").strip().rstrip("/")
if not host.lower().startswith(("http://", "https://")):
    host = "http://" + host

try:
    u = urllib.parse.urlsplit(host)
    port = u.port
except ValueError:
    print(json.dumps({"ok": False, "error": "LM Studio host URL is not valid"}))
    sys.exit(0)
if (u.scheme not in ("http", "https") or not u.hostname or
        u.path or u.query or u.fragment or any(c.isspace() for c in host) or chr(92) in host):
    print(json.dumps({"ok": False, "error": "LM Studio host URL is not valid"}))
    sys.exit(0)
if u.username is not None or u.password is not None or "@" in (u.netloc or ""):
    print(json.dumps({"ok": False, "error": "LM Studio host URL must not contain credentials"}))
    sys.exit(0)
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

def get_json(path):
    req = urllib.request.Request(f"{host}{path}", headers={"Accept": "application/json"})
    with opener.open(req, timeout=2.5) as resp:
        return json.loads(resp.read().decode("utf-8"))

models = None
try:
    res = get_json("/api/v0/models")
    models = res.get("data") if isinstance(res, dict) else res
except Exception:
    try:
        res = get_json("/v1/models")
        models = res.get("data") if isinstance(res, dict) else []
    except Exception:
        print(json.dumps({"ok": False, "error": "LM Studio server not found or not running"}))
        sys.exit(0)

def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None

def _str(v, n=120):
    return v[:n] if isinstance(v, str) else None

projected = []
for m in (models if isinstance(models, list) else [])[:64]:
    if not isinstance(m, dict):
        continue
    row = {
        "id": _str(m.get("id")),
        "quantization": _str(m.get("quantization"), 32),
        "loaded_context_length": _num(m.get("loaded_context_length")),
    }
    if "state" in m:
        row["state"] = _str(m.get("state"), 32)
    projected.append(row)

print(json.dumps({"ok": True, "models": projected}))
`;

function normalizeLmStudio(payload, machine) {
  const now = Date.now();
  const models = Array.isArray(payload.models) ? payload.models : [];
  const loaded = models.filter((m) => m.state === "loaded" || !("state" in m));
  const totalCount = models.length;
  const loadedCount = loaded.length;

  const buckets = loaded.slice(0, 6).map((m, i) => {
    const quant = m.quantization ? ` · ${m.quantization}` : "";
    const ctx = m.loaded_context_length ? ` · ${Math.round(m.loaded_context_length / 1024)}k ctx` : "";
    return {
      id: `lms-${i}`,
      name: m.id || `Model ${i + 1}`,
      window: m.quantization || "loaded",
      remainingFraction: 1,
      resetMs: null,
      description: `Loaded${quant}${ctx}`,
    };
  });

  if (buckets.length === 0) {
    buckets.push({
      id: "lms-idle",
      name: "Local Server Ready",
      window: "plan",
      remainingFraction: 1,
      resetMs: null,
      description: `${totalCount} models available · 0 loaded`,
    });
  }

  return {
    providerId: "lmstudio",
    machine: machine || null,
    account: {
      label: loadedCount > 0 ? `${loadedCount} loaded` : "Idle",
      email: null,
      plan: `${totalCount} models`,
    },
    fetchedAt: now,
    lowestRemaining: 1,
    nextResetMs: null,
    summary: loadedCount > 0 ? `${loadedCount} run` : formatPercent(1),
    note: "Local LM Studio server. Reports loaded models and quantization.",
    credits: {
      label: "LOADED",
      display: String(loadedCount),
      sub: `${totalCount} installed models`,
    },
    groups: [
      {
        id: "lmstudio-models",
        name: "LM Studio Local Server",
        description:
          loadedCount > 0
            ? loaded.map((m) => m.id).filter(Boolean).slice(0, 3).join(", ")
            : "Local server ready",
        lowestRemaining: 1,
        buckets,
      },
    ],
  };
}

export const lmstudioProvider = {
  id: "lmstudio",
  code: "LMS",
  name: "LM Studio",
  shortName: "LM Studio",
  subtitle: "Local Model Server",
  optional: true,
  implemented: true,
  commandHint: "LM Studio /api/v0/models",
  launchCmd: ["lms", "status"],
  async fetch({ exec, machine, profile }) {
    const env = { ...(profile?.env || {}) };
    if (profile?.configDir && !env.LMSTUDIO_HOST) {
      env.LMSTUDIO_HOST = profile.configDir;
    }

    const res = await runPython(exec, machine, LMSTUDIO_FETCH_SCRIPT, [], 8000, env);
    if (res.code !== 0) {
      throw helperExitError(res, "LM Studio");
    }
    const payload = parseJsonPayload(res.stdout, "lmstudio status");
    if (!payload.ok) {
      throw new Error(payload.error || "LM Studio server not found");
    }
    const snap = normalizeLmStudio(payload, machine);
    snap.profileId = profile?.id || "default";
    if (profile?.label) snap.profileLabel = profile.label;
    return snap;
  },
};
