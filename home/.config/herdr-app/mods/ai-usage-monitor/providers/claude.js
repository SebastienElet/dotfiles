import { clampFraction, formatPercent, parseResetTime } from "../format.js";
import { parseJsonPayload, runPython, SAFE_HTTP_PY, helperExitError } from "./runtime.js";

// Runs locally or on a remote Herdr machine so OAuth tokens never leave the host.
// Reads the freshest accessToken from macOS Keychain or ~/.claude/.credentials.json
// without consuming refresh tokens.
const CLAUDE_FETCH_SCRIPT = `${SAFE_HTTP_PY}
ALLOWED_HOSTS = {"api.anthropic.com"}

import hashlib, json, os, subprocess, sys, urllib.request, urllib.error

def read_json(path):
    raw = read_small_file(path, 2 * 1024 * 1024)
    if raw is None:
        return None
    try:
        return json.loads(raw)
    except Exception:
        return None

def format_plan(sub_type, tier):
    tier_l = (tier if isinstance(tier, str) else "").lower()
    sub_l = (sub_type if isinstance(sub_type, str) else "").lower()
    if "20x" in tier_l:
        return "Max 20x"
    if "5x" in tier_l:
        return "Max 5x"
    if sub_l == "max":
        return "Max"
    if sub_l == "pro":
        return "Pro"
    if sub_l == "team":
        return "Team"
    if sub_l == "enterprise":
        return "Enterprise"
    return sub_type.title() if isinstance(sub_type, str) and sub_type else None

include_identity = len(sys.argv) > 1 and sys.argv[1] == "1"
home = os.path.expanduser("~")
custom_config_dir = os.environ.get("CLAUDE_CONFIG_DIR") or ""
claude_dir = os.path.abspath(os.path.expanduser(custom_config_dir)) if custom_config_dir else os.path.join(home, ".claude")
claude_json = (
    (read_json(os.path.join(claude_dir, ".claude.json"))
     or (None if custom_config_dir else read_json(os.path.join(home, ".claude.json"))))
    if include_identity else None
) or {}
oauth_acct = claude_json.get("oauthAccount") or {}

candidates = []
if sys.platform == "darwin":
    kc_services = []
    if custom_config_dir:
        digest = hashlib.sha256(claude_dir.encode("utf-8")).hexdigest()[:8]
        kc_services.append(f"Claude Code-credentials-{digest}")
    else:
        kc_services.append("Claude Code-credentials")
    for svc in kc_services:
        try:
            r = subprocess.run(
                ["security", "find-generic-password", "-s", svc, "-w"],
                capture_output=True, text=True, timeout=5
            )
            if r.returncode == 0 and r.stdout.strip():
                kc = json.loads(r.stdout.strip())
                o = kc.get("claudeAiOauth")
                if isinstance(o, dict) and o.get("accessToken"):
                    candidates.append(o)
        except Exception:
            pass

cred_file = read_json(os.path.join(claude_dir, ".credentials.json"))
if isinstance(cred_file, dict):
    o = cred_file.get("claudeAiOauth")
    if isinstance(o, dict) and o.get("accessToken"):
        candidates.append(o)

# Deduplicate by token and try the freshest expiresAt first.
def _exp(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else 0

by_tok = {}
for c in candidates:
    tok = c.get("accessToken")
    if not isinstance(tok, str) or not tok.strip():
        continue
    exp = _exp(c.get("expiresAt"))
    if tok not in by_tok or exp > _exp(by_tok[tok].get("expiresAt")):
        by_tok[tok] = c
ordered = sorted(by_tok.values(), key=lambda x: _exp(x.get("expiresAt")), reverse=True)

primary_meta = ordered[0] if ordered else {}
account = {
    "email": (oauth_acct.get("emailAddress") or None) if include_identity else None,
    "orgName": (oauth_acct.get("organizationName") or None) if include_identity else None,
    "plan": format_plan(primary_meta.get("subscriptionType"), primary_meta.get("rateLimitTier")),
}

if not ordered:
    print(json.dumps({
        "ok": False,
        "status": 0,
        "error": "No Claude Code OAuth credentials found. Sign in with 'claude' first.",
    }))
    sys.exit(0)

# Only the fields normalizeClaude() reads cross the stdout boundary; anything
# else the API adds (ids, names, org details) stays on this host.
def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None

def _str(v, n=120):
    return v[:n] if isinstance(v, str) else None

def _window(w):
    if not isinstance(w, dict):
        return None
    return {"utilization": _num(w.get("utilization")), "utilization_precise": _num(w.get("utilization_precise")), "resets_at": _str(w.get("resets_at"), 64)}

def _money(m):
    if not isinstance(m, dict):
        return None
    return {"amount_minor": _num(m.get("amount_minor")), "exponent": _num(m.get("exponent")), "currency": _str(m.get("currency"), 8)}

def project_usage(u):
    if not isinstance(u, dict):
        return {}
    out = {}
    for k in ("five_hour", "seven_day", "seven_day_sonnet", "seven_day_opus"):
        w = _window(u.get(k))
        if w:
            out[k] = w
    lims = []
    for lim in (u.get("limits") if isinstance(u.get("limits"), list) else [])[:32]:
        if not isinstance(lim, dict):
            continue
        scope = lim.get("scope") if isinstance(lim.get("scope"), dict) else {}
        model = scope.get("model") if isinstance(scope.get("model"), dict) else {}
        lims.append({
            "kind": _str(lim.get("kind"), 32),
            "percent": _num(lim.get("percent")),
            "percent_precise": _num(lim.get("percent_precise")),
            "resets_at": _str(lim.get("resets_at"), 64),
            "scope": {"model": {"display_name": _str(model.get("display_name"), 64), "id": _str(model.get("id"), 64)}, "surface": _str(scope.get("surface"), 64)},
        })
    if lims:
        out["limits"] = lims
    extra = u.get("extra_usage")
    if isinstance(extra, dict):
        out["extra_usage"] = {"is_enabled": extra.get("is_enabled") is True}
    spend = u.get("spend")
    if isinstance(spend, dict):
        out["spend"] = {"used": _money(spend.get("used")), "limit": _money(spend.get("limit"))}
    return out

def parse_retry_after(value):
    # Retry-After is either delta-seconds or an HTTP-date (RFC 9110 10.2.3).
    if value is None:
        return None
    try:
        v = str(value).strip()
        if v.isascii() and v.isdigit():
            return int(v)
        import datetime, email.utils, time as _time
        dt = email.utils.parsedate_to_datetime(v)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        return max(0, int(round(dt.timestamp() - _time.time())))
    except Exception:
        return None

last_status = 0
last_reason = "network"
last_retry_after = None
for c in ordered:
    req = urllib.request.Request(
        "https://api.anthropic.com/api/oauth/usage",
        headers={
            "Authorization": f"Bearer {c['accessToken']}",
            "anthropic-beta": "oauth-2025-04-20",
            "User-Agent": "ai-usage-monitor/1.0",
            "Accept": "application/json",
        },
    )
    try:
        with safe_urlopen(req, timeout=15) as resp:
            usage = project_usage(json.loads(resp.read().decode("utf-8")))
            account["plan"] = format_plan(c.get("subscriptionType"), c.get("rateLimitTier")) or account["plan"]
            print(json.dumps({"ok": True, "usage": usage, "account": account}))
            sys.exit(0)
    except urllib.error.HTTPError as e:
        # The response body is never forwarded: it can carry account details.
        last_status = e.code
        last_reason = "http"
        try:
            last_retry_after = parse_retry_after(e.headers.get("Retry-After") if e.headers else None)
        except Exception:
            last_retry_after = None
        if e.code == 401:
            continue
        break
    except json.JSONDecodeError:
        last_status = 0
        last_reason = "parse"
        break
    except ValueError:
        last_status = 0
        last_reason = "refused"
        break
    except Exception:
        last_status = 0
        last_reason = "network"
        break

print(json.dumps({
    "ok": False,
    "status": last_status,
    "reason": last_reason,
    "retryAfterSec": last_retry_after,
}))
`;

function formatMinorCurrency(amountMinor, exponent = 2, currency = "USD") {
  const value = Number(amountMinor || 0) / Math.pow(10, exponent);
  if (currency === "USD") return `$${value.toFixed(2)}`;
  return `${value.toFixed(2)} ${currency}`;
}

function normalizeClaude(payload, machine) {
  const usage = payload?.usage || {};
  const account = payload?.account || null;
  const now = Date.now();

  let lowestRemaining = 1;
  let nextResetMs = null;

  const track = (frac, resetMs) => {
    if (frac < lowestRemaining) lowestRemaining = frac;
    if (resetMs && resetMs > now && (nextResetMs === null || resetMs < nextResetMs)) {
      nextResetMs = resetMs;
    }
  };

  const mainBuckets = [];
  if (usage.five_hour && typeof usage.five_hour === "object") {
    const used = Number(usage.five_hour.utilization_precise ?? usage.five_hour.utilization ?? 0);
    const remainingFraction = clampFraction(1 - used / 100);
    const resetMs = parseResetTime(usage.five_hour.resets_at);
    track(remainingFraction, resetMs);
    mainBuckets.push({
      id: "five-hour",
      name: "5-Hour Session Window",
      window: "5h",
      remainingFraction,
      resetMs,
      description: "",
    });
  }

  if (usage.seven_day && typeof usage.seven_day === "object") {
    const used = Number(usage.seven_day.utilization_precise ?? usage.seven_day.utilization ?? 0);
    const remainingFraction = clampFraction(1 - used / 100);
    const resetMs = parseResetTime(usage.seven_day.resets_at);
    track(remainingFraction, resetMs);
    mainBuckets.push({
      id: "seven-day",
      name: "7-Day Weekly Window",
      window: "weekly",
      remainingFraction,
      resetMs,
      description: "",
    });
  }

  const groups = [];
  if (mainBuckets.length > 0) {
    groups.push({
      id: "claude-subscription",
      name: "Claude Subscription",
      description: account?.plan ? `Plan: ${account.plan} — rolling session & weekly limits` : "Rolling session & weekly limits",
      lowestRemaining: mainBuckets.reduce((m, b) => Math.min(m, b.remainingFraction), 1),
      buckets: mainBuckets,
    });
  }

  // Optional model-scoped weekly buckets (e.g. Sonnet / Opus / scoped models).
  const scopedBuckets = [];
  const seenScoped = new Set();
  if (Array.isArray(usage.limits)) {
    for (let i = 0; i < usage.limits.length; i++) {
      const lim = usage.limits[i];
      if (!lim || lim.kind !== "weekly_scoped") continue;
      const modelName = lim.scope?.model?.display_name || lim.scope?.model?.id || lim.scope?.surface || `Model ${i + 1}`;
      const key = modelName.toLowerCase();
      if (seenScoped.has(key)) continue;
      seenScoped.add(key);
      const used = Number(lim.percent_precise ?? lim.percent ?? 0);
      const remainingFraction = clampFraction(1 - used / 100);
      const resetMs = parseResetTime(lim.resets_at);
      track(remainingFraction, resetMs);
      scopedBuckets.push({
        id: `scoped-${key.replace(/[^a-z0-9]+/g, "-")}`,
        name: `${modelName} (Weekly)`,
        window: `${modelName} Weekly`,
        remainingFraction,
        resetMs,
        description: "",
      });
    }
  }

  for (const [field, label] of [
    ["seven_day_sonnet", "Sonnet Weekly"],
    ["seven_day_opus", "Opus Weekly"],
  ]) {
    const entry = usage[field];
    if (entry && typeof entry === "object" && !seenScoped.has(label.toLowerCase())) {
      const used = Number(entry.utilization_precise ?? entry.utilization ?? 0);
      const remainingFraction = clampFraction(1 - used / 100);
      const resetMs = parseResetTime(entry.resets_at);
      track(remainingFraction, resetMs);
      scopedBuckets.push({
        id: field,
        name: label,
        window: label,
        remainingFraction,
        resetMs,
        description: "",
      });
    }
  }

  if (scopedBuckets.length > 0) {
    groups.push({
      id: "claude-model-weekly",
      name: "Model-Specific Weekly",
      description: "Per-model weekly sub-allocations",
      lowestRemaining: scopedBuckets.reduce((m, b) => Math.min(m, b.remainingFraction), 1),
      buckets: scopedBuckets,
    });
  }

  let credits = null;
  const extra = usage.extra_usage;
  const spend = usage.spend;
  if (extra?.is_enabled && spend?.used) {
    const usedStr = formatMinorCurrency(spend.used.amount_minor, spend.used.exponent ?? 2, spend.used.currency || "USD");
    const limitStr = spend.limit
      ? formatMinorCurrency(spend.limit.amount_minor, spend.limit.exponent ?? 2, spend.limit.currency || "USD")
      : null;
    credits = {
      label: "EXTRA USAGE",
      display: usedStr,
      sub: limitStr ? `Limit ${limitStr}` : "Extra usage enabled",
    };
  } else {
    credits = {
      label: "PLAN & EXTRA",
      display: account?.plan || "Claude",
      sub: extra?.is_enabled ? "Extra usage on" : "Extra usage off",
    };
  }

  return {
    providerId: "claude",
    machine: machine || null,
    account,
    fetchedAt: now,
    lowestRemaining,
    nextResetMs,
    summary: formatPercent(lowestRemaining),
    note: "Claude Code tracks a rolling 5-hour session window and a 7-day weekly limit via your Claude.ai OAuth credentials (read-only; refresh tokens are never modified).",
    credits,
    groups,
  };
}

// Helper stdout and stderr are never shown verbatim: they can carry upstream
// response text. Only a credential-reference failure (a variable name) and the
// exit code are surfaced.
export { helperExitError };

// Builds the user-facing error from the helper's typed fields only.
export function claudeErrorText(payload) {
  if (payload?.error) return String(payload.error);
  if (payload?.reason === "parse") return "Anthropic usage API returned an unexpected response";
  if (payload?.reason === "refused") return "Claude usage request refused: not an approved HTTPS endpoint";
  if (payload?.reason === "network" || !payload?.status) return "Couldn't reach the Anthropic usage API (network error)";
  return `Anthropic usage API error (HTTP ${payload.status})`;
}

export const claudeProvider = {
  id: "claude",
  code: "CLD",
  name: "Claude Code",
  shortName: "Claude",
  subtitle: "Anthropic Subscription",
  implemented: true,
  commandHint: "Claude OAuth /api/oauth/usage",
  launchCmd: ["claude"],
  async fetch({ exec, machine, profile, includeIdentity = false }) {
    const env = { ...(profile?.env || {}) };
    if (profile?.configDir && !env.CLAUDE_CONFIG_DIR) {
      env.CLAUDE_CONFIG_DIR = profile.configDir;
    }

    const res = await runPython(exec, machine, CLAUDE_FETCH_SCRIPT, [includeIdentity ? "1" : "0"], 25000, env);
    if (res.code !== 0) throw helperExitError(res, "Claude usage");
    const payload = parseJsonPayload(res.stdout, "claude usage");
    if (!payload.ok) {
      if (payload.status === 429) {
        const err = new Error("Anthropic usage API rate-limited (429) — backing off automatically.");
        err.rateLimited = true;
        if (typeof payload.retryAfterSec === "number" && payload.retryAfterSec > 0) {
          err.retryAfterSec = payload.retryAfterSec;
        }
        throw err;
      }
      if (payload.status === 401) {
        throw new Error("Claude OAuth token expired — open Claude Code once to refresh login.");
      }
      throw new Error(claudeErrorText(payload));
    }
    const snap = normalizeClaude(payload, machine);
    snap.profileId = profile?.id || "default";
    if (profile?.label) snap.profileLabel = profile.label;
    return snap;
  },
};
