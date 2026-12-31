import { clampFraction, formatPercent, parseResetTime, windowKeyFromMinutes } from "../format.js";
import { parseJsonPayload, runPython } from "./runtime.js";
import { helperExitError } from "./runtime.js";

// Queries Codex's official JSON-RPC app-server (`account/rateLimits/read`) over stdio
// so Codex handles token refresh and backend auth itself without burning any tokens.
const CODEX_FETCH_SCRIPT = `
import base64, json, os, select, shutil, stat, subprocess, sys, time

def find_codex():
    found = shutil.which("codex")
    if found:
        return found
    home = os.path.expanduser("~")
    for p in (
        os.path.join(home, ".local", "bin", "codex"),
        "/opt/homebrew/bin/codex",
        "/usr/local/bin/codex",
    ):
        if os.path.isfile(p) and os.access(p, os.X_OK):
            return p
    return None

include_identity = len(sys.argv) > 1 and sys.argv[1] == "1"

def read_account_info():
    codex_home = os.path.expanduser(os.environ.get("CODEX_HOME") or os.path.join(os.path.expanduser("~"), ".codex"))
    auth_path = os.path.join(codex_home, "auth.json")
    try:
        fd = os.open(auth_path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
        with os.fdopen(fd, "rb") as f:
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                raise ValueError()
            raw = f.read(1024 * 1024 + 1)
        if len(raw) > 1024 * 1024:
            raise ValueError()
        d = json.loads(raw.decode("utf-8", "ignore"))
        idt = (d.get("tokens") or {}).get("id_token") or ""
        parts = idt.split(".")
        if len(parts) >= 2:
            pad = parts[1] + "=" * (-len(parts[1]) % 4)
            claims = json.loads(base64.urlsafe_b64decode(pad))
            plan = (claims.get("https://api.openai.com/auth") or {}).get("chatgpt_plan_type")
            return {
                "email": (claims.get("email") or None) if include_identity else None,
                "label": (claims.get("name") or None) if include_identity else None,
                "plan": plan.title() if isinstance(plan, str) and plan else None,
            }
    except Exception:
        pass
    return {"email": None, "label": None, "plan": None}

account = read_account_info()
codex_bin = find_codex()
if not codex_bin:
    print(json.dumps({"ok": False, "error": "codex CLI not found in PATH or ~/.local/bin"}))
    sys.exit(0)

# The app-server's stderr is never read or forwarded: it can echo account details.
p = subprocess.Popen(
    [codex_bin, "app-server", "--stdio"],
    stdin=subprocess.PIPE,
    stdout=subprocess.PIPE,
    stderr=subprocess.DEVNULL,
    bufsize=0,
)

result = None
error = None
try:
    reqs = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"clientInfo": {"name": "ai-usage-monitor", "version": "0.2.0"}}},
        {"jsonrpc": "2.0", "method": "initialized", "params": {}},
        {"jsonrpc": "2.0", "id": 2, "method": "account/rateLimits/read", "params": {}},
    ]
    try:
        for r in reqs:
            p.stdin.write((json.dumps(r) + "\\n").encode("utf-8"))
        p.stdin.flush()
    except OSError:
        error = "Codex app-server closed unexpectedly"

    deadline = time.monotonic() + 18.0
    pending = bytearray()
    while time.monotonic() < deadline:
        newline = pending.find(b"\\n")
        if newline < 0:
            ready, _, _ = select.select([p.stdout], [], [], min(0.25, max(0, deadline - time.monotonic())))
            if not ready:
                continue
            chunk = os.read(p.stdout.fileno(), 65536)
            if not chunk:
                break
            pending.extend(chunk)
            if len(pending) > 1024 * 1024:
                break
            continue
        line = bytes(pending[:newline])
        del pending[:newline + 1]
        try:
            msg = json.loads(line)
        except (ValueError, UnicodeError):
            continue
        if not isinstance(msg, dict):
            continue
        if msg.get("id") == 2:
            if "result" in msg:
                result = msg["result"]
            elif "error" in msg:
                e = msg["error"] if isinstance(msg["error"], dict) else {}
                text = str(e.get("message") or "").lower()
                # Map to a fixed message: the server's own text is not forwarded.
                if any(w in text for w in ("not logged in", "not signed in", "login", "unauthorized", "authenticat")):
                    error = "Codex is not logged in (run 'codex login')."
                else:
                    code = e.get("code")
                    error = "Codex app-server returned an error" + (f" (code {code})" if isinstance(code, int) else "")
            break
finally:
    try:
        p.terminate()
        p.wait(timeout=1.5)
    except Exception:
        try:
            p.kill()
            p.wait(timeout=1)
        except Exception:
            pass

def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None

def _str(v, n=64):
    return v[:n] if isinstance(v, str) else None

def _window(w):
    if not isinstance(w, dict):
        return None
    return {"usedPercent": _num(w.get("usedPercent")), "resetsAt": w.get("resetsAt") if isinstance(w.get("resetsAt"), (int, float, str)) else None, "windowDurationMins": _num(w.get("windowDurationMins"))}

def _limit(rl):
    if not isinstance(rl, dict):
        return None
    out = {k: _str(rl.get(k)) for k in ("limitId", "limitName", "normalModelSlug", "planType")}
    out["primary"] = _window(rl.get("primary"))
    out["secondary"] = _window(rl.get("secondary"))
    cr = rl.get("credits")
    if isinstance(cr, dict):
        bal = cr.get("balance")
        out["credits"] = {"unlimited": cr.get("unlimited") is True, "hasCredits": cr.get("hasCredits") is True, "balance": bal if isinstance(bal, (int, float, str)) and not isinstance(bal, bool) else None}
    return out

# Only the fields normalizeCodex() reads leave this host.
def project(r):
    if not isinstance(r, dict):
        return {}
    out = {}
    if r.get("rateLimits") is not None:
        out["rateLimits"] = _limit(r.get("rateLimits"))
    by_id = r.get("rateLimitsByLimitId")
    if isinstance(by_id, dict):
        out["rateLimitsByLimitId"] = {str(k)[:64]: _limit(v) for k, v in list(by_id.items())[:16] if isinstance(v, dict)}
    rc = r.get("rateLimitResetCredits")
    if isinstance(rc, dict):
        out["rateLimitResetCredits"] = {"availableCount": _num(rc.get("availableCount"))}
    if include_identity:
        out["accountId"] = _str(r.get("accountId"), 128)
    return out

if result is not None:
    print(json.dumps({"ok": True, "result": project(result), "account": account}))
else:
    print(json.dumps({"ok": False, "error": error or "Timed out reading Codex rate limits"}))
`;

function titleCase(str) {
  return String(str || "")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function normalizeCodex(payload, machine) {
  const result = payload?.result || {};
  const now = Date.now();
  const baseLimit = result.rateLimits || null;
  const byId = result.rateLimitsByLimitId && typeof result.rateLimitsByLimitId === "object"
    ? result.rateLimitsByLimitId
    : baseLimit
      ? { [baseLimit.limitId || "codex"]: baseLimit }
      : {};

  const planRaw = baseLimit?.planType || payload?.account?.plan || null;
  const plan = planRaw ? titleCase(planRaw) : null;
  const account = {
    email: payload?.account?.email || null,
    label: null,
    name: payload?.account?.label || null,
    plan,
    id: result.accountId || null,
  };

  let lowestRemaining = 1;
  let nextResetMs = null;

  const track = (frac, resetMs) => {
    if (frac < lowestRemaining) lowestRemaining = frac;
    if (resetMs && resetMs > now && (nextResetMs === null || resetMs < nextResetMs)) {
      nextResetMs = resetMs;
    }
  };

  const groups = Object.entries(byId).map(([limitKey, rl], idx) => {
    const buckets = [];
    for (const [slot, fallbackName] of [
      ["primary", "5-Hour Window"],
      ["secondary", "Weekly Window"],
    ]) {
      const b = rl?.[slot];
      if (!b || typeof b !== "object") continue;
      const usedPct = Number(b.usedPercent ?? 0);
      const remainingFraction = clampFraction(1 - usedPct / 100);
      const resetMs = parseResetTime(b.resetsAt);
      const windowKey = windowKeyFromMinutes(b.windowDurationMins);
      track(remainingFraction, resetMs);
      buckets.push({
        id: `${limitKey}-${slot}`,
        name: fallbackName,
        window: windowKey,
        remainingFraction,
        resetMs,
        description: "",
      });
    }

    const groupLowest = buckets.reduce((m, b) => Math.min(m, b.remainingFraction), 1);
    const displayName = rl?.limitName || (limitKey === "codex" ? "Codex" : titleCase(limitKey));

    return {
      id: limitKey || `codex-${idx}`,
      name: displayName,
      description: rl?.normalModelSlug ? `Model: ${rl.normalModelSlug}` : plan ? `ChatGPT ${plan} rate limits` : "Codex rate limits",
      lowestRemaining: groupLowest,
      buckets,
    };
  });

  let credits = null;
  const rlCredits = baseLimit?.credits;
  const resetCredits = result.rateLimitResetCredits;
  if (rlCredits?.unlimited) {
    credits = {
      label: "CREDITS",
      display: "Unlimited",
      sub: plan ? `${plan} plan` : "Unlimited tier",
    };
  } else if (rlCredits?.hasCredits && Number(rlCredits.balance) > 0) {
    credits = {
      label: "CREDITS",
      display: String(rlCredits.balance),
      sub: plan ? `${plan} balance` : "Available balance",
    };
  } else if (typeof resetCredits?.availableCount === "number" && resetCredits.availableCount > 0) {
    credits = {
      label: "RESET CREDITS",
      display: String(resetCredits.availableCount),
      sub: `${plan ? `${plan} · ` : ""}Free full reset${resetCredits.availableCount === 1 ? "" : "s"}`,
    };
  } else {
    credits = {
      label: "PLAN",
      display: plan || "Codex",
      sub: "ChatGPT subscription",
    };
  }

  return {
    providerId: "codex",
    machine: machine || null,
    account,
    fetchedAt: now,
    lowestRemaining,
    nextResetMs,
    summary: formatPercent(lowestRemaining),
    note: "Fetched via `codex app-server --stdio` (`account/rateLimits/read`), using Codex's own auth and automatic token refresh without burning tokens.",
    credits,
    groups,
  };
}

export const codexProvider = {
  id: "codex",
  code: "CDX",
  name: "Codex",
  shortName: "Codex",
  subtitle: "OpenAI Codex CLI",
  implemented: true,
  commandHint: "codex app-server account/rateLimits/read",
  launchCmd: ["codex"],
  async fetch({ exec, machine, profile, includeIdentity = false }) {
    const env = { ...(profile?.env || {}) };
    if (profile?.configDir && !env.CODEX_HOME) {
      env.CODEX_HOME = profile.configDir;
    }

    const res = await runPython(exec, machine, CODEX_FETCH_SCRIPT, [includeIdentity ? "1" : "0"], 25000, env);
    if (res.code !== 0) throw helperExitError(res, "Codex usage");
    const payload = parseJsonPayload(res.stdout, "codex rateLimits");
    if (!payload.ok) {
      throw new Error(payload.error || "Failed to fetch Codex rate limits");
    }
    const snap = normalizeCodex(payload, machine);
    snap.profileId = profile?.id || "default";
    if (profile?.label) snap.profileLabel = profile.label;
    return snap;
  },
};
