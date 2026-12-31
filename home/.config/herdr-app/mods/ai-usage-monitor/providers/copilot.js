import { cleanProfileEnv } from "./accounts.js";
import { clampFraction, formatPercent, parseResetTime } from "../format.js";
import { parseJsonPayload, runPython, SAFE_HTTP_PY } from "./runtime.js";
import { helperExitError } from "./runtime.js";

// Queries GitHub Copilot's internal user quota endpoint using an existing Copilot
// OAuth token (~/.config/github-copilot/apps.json, hosts.json, or `gh auth token`).
const COPILOT_FETCH_SCRIPT = `${SAFE_HTTP_PY}
ALLOWED_HOSTS = {"api.github.com"}

import json, os, shutil, subprocess, sys, urllib.request, urllib.error

def read_json(path):
    raw = read_small_file(path, 1024 * 1024)
    if raw is None:
        return None
    try:
        return json.loads(raw)
    except Exception:
        return None

home = os.path.expanduser("~")
custom_cfg_dir = (os.environ.get("COPILOT_CONFIG_DIR") or "").strip()
cfg_dir = os.path.expanduser(custom_cfg_dir) if custom_cfg_dir else os.path.join(home, ".config", "github-copilot")

include_identity = len(sys.argv) > 1 and sys.argv[1] == "1"
explicit_token = len(sys.argv) > 2 and sys.argv[2] == "1"
tokens = []
for env_k in (("COPILOT_TOKEN", "GITHUB_TOKEN", "GH_TOKEN") if explicit_token or not custom_cfg_dir else ()):
    v = (os.environ.get(env_k) or "").strip()
    if v:
        tokens.append(v)
        if explicit_token:
            break

if not explicit_token:
    for fname in ("apps.json", "hosts.json"):
        d = read_json(os.path.join(cfg_dir, fname))
        if isinstance(d, dict):
            for entry in d.values():
                tok = entry.get("oauth_token") if isinstance(entry, dict) else None
                if isinstance(tok, str) and tok.strip():
                    tokens.append(tok.strip())

    if not tokens and not custom_cfg_dir:
        gh = shutil.which("gh") or ("/opt/homebrew/bin/gh" if os.path.isfile("/opt/homebrew/bin/gh") else None)
        if gh:
            try:
                r = subprocess.run([gh, "auth", "token"], capture_output=True, text=True, timeout=4)
                if r.returncode == 0 and r.stdout.strip():
                    tokens.append(r.stdout.strip())
            except Exception:
                pass

# Deduplicate while preserving order.
seen = set()
ordered = []
for t in tokens:
    if t not in seen:
        seen.add(t)
        ordered.append(t)

if not ordered:
    print(json.dumps({"ok": False, "error": "No GitHub Copilot credentials found."}))
    sys.exit(0)


def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None

def _str(v, n=64):
    return v[:n] if isinstance(v, str) else None

# Only the fields normalizeCopilot() reads leave this host.
def project(d):
    if not isinstance(d, dict):
        return {}
    out = {
        "copilot_plan": _str(d.get("copilot_plan")),
        "quota_reset_date_utc": _str(d.get("quota_reset_date_utc")),
        "quota_reset_date": _str(d.get("quota_reset_date")),
        "quota_snapshots": {},
    }
    snaps = d.get("quota_snapshots") if isinstance(d.get("quota_snapshots"), dict) else {}
    for k in ("premium_interactions", "chat", "completions"):
        q = snaps.get(k)
        if isinstance(q, dict):
            out["quota_snapshots"][k] = {
                "unlimited": q.get("unlimited") is True,
                "percent_remaining": _num(q.get("percent_remaining")),
                "entitlement": _num(q.get("entitlement")),
                "remaining": _num(q.get("remaining")),
            }
    if include_identity:
        out["login"] = _str(d.get("login"))
    return out

def parse_retry_after(value):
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

last_err = "Copilot quota unavailable"
for tok in ordered:
    req = urllib.request.Request(
        "https://api.github.com/copilot_internal/user",
        headers={
            "Authorization": f"token {tok}",
            "Accept": "application/json",
            "User-Agent": "ai-usage-monitor/1.0",
            "Editor-Version": "vscode/1.99.0",
        },
    )
    try:
        with safe_urlopen(req, timeout=12) as resp:
            data = project(json.loads(resp.read().decode("utf-8")))
            print(json.dumps({"ok": True, "data": data}))
            sys.exit(0)
    except urllib.error.HTTPError as e:
        hdrs = e.headers or {}
        retry_after = parse_retry_after(hdrs.get("Retry-After"))
        secondary = e.code == 403 and (retry_after is not None or str(hdrs.get("x-ratelimit-remaining") or "").strip() == "0")
        if e.code == 429 or secondary:
            # A rate limit applies to the caller, not the token: trying the
            # next credential would only extend it.
            print(json.dumps({"ok": False, "status": 429, "retryAfterSec": retry_after, "error": "GitHub Copilot API rate-limited (429)"}))
            sys.exit(0)
        if e.code in (401, 403, 404):
            last_err = f"GitHub Copilot not enabled or token lacks access (HTTP {e.code})"
        else:
            last_err = f"GitHub Copilot API error (HTTP {e.code})"
    except json.JSONDecodeError:
        last_err = "GitHub Copilot API returned an unexpected response"
        break
    except ValueError:
        last_err = "Copilot request refused: not an approved HTTPS endpoint"
        break
    except Exception:
        last_err = "Couldn't reach the GitHub Copilot API (network error)"
        break

print(json.dumps({"ok": False, "error": last_err}))
`;

function normalizeCopilot(data, machine) {
  const now = Date.now();
  const plan = data?.copilot_plan
    ? String(data.copilot_plan).replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
    : "Copilot";
  const resetMs = parseResetTime(data?.quota_reset_date_utc || data?.quota_reset_date);
  const snapshots = data?.quota_snapshots || {};

  const buckets = [];
  let lowestRemaining = 1;

  const snapEntries = [
    ["premium_interactions", "Premium Requests", "monthly"],
    ["chat", "Chat Requests", "monthly"],
    ["completions", "Code Completions", "monthly"],
  ];

  for (const [key, label, win] of snapEntries) {
    const q = snapshots[key];
    if (!q || typeof q !== "object") continue;
    if (q.unlimited) {
      buckets.push({
        id: key,
        name: `${label} (Unlimited)`,
        window: win,
        remainingFraction: 1,
        resetMs: null,
        description: "Unlimited on current plan",
      });
      continue;
    }
    let remFrac = 1;
    if (typeof q.percent_remaining === "number") {
      remFrac = clampFraction(q.percent_remaining / 100);
    } else if (typeof q.entitlement === "number" && q.entitlement > 0 && typeof q.remaining === "number") {
      remFrac = clampFraction(q.remaining / q.entitlement);
    }
    if (remFrac < lowestRemaining) lowestRemaining = remFrac;
    const desc =
      typeof q.remaining === "number" && typeof q.entitlement === "number"
        ? `${q.remaining} / ${q.entitlement} remaining`
        : "";
    buckets.push({
      id: key,
      name: label,
      window: win,
      remainingFraction: remFrac,
      resetMs,
      description: desc,
    });
  }

  if (buckets.length === 0) {
    throw new Error("No Copilot quota snapshots found on this GitHub account.");
  }

  const prem = snapshots.premium_interactions;
  const credits =
    prem && !prem.unlimited && typeof prem.remaining === "number" && typeof prem.entitlement === "number"
      ? {
          label: "PREMIUM LEFT",
          display: `${prem.remaining}/${prem.entitlement}`,
          sub: `${plan} monthly pool`,
          remaining: prem.remaining,
        }
      : {
          label: "PLAN",
          display: plan,
          sub: "GitHub Copilot",
        };

  return {
    providerId: "copilot",
    machine: machine || null,
    account: {
      label: null,
      name: data?.login || null,
      email: null,
      plan,
    },
    fetchedAt: now,
    lowestRemaining,
    nextResetMs: resetMs && resetMs > now ? resetMs : null,
    summary: formatPercent(lowestRemaining),
    note: "Fetched read-only from GitHub Copilot's user quota endpoint using your existing Copilot or gh OAuth login.",
    credits,
    groups: [
      {
        id: "copilot-quota",
        name: `GitHub ${plan}`,
        description: "Monthly Copilot request allowances",
        lowestRemaining,
        buckets,
      },
    ],
  };
}

export const copilotProvider = {
  id: "copilot",
  code: "COP",
  name: "GitHub Copilot",
  shortName: "Copilot",
  subtitle: "GitHub Subscription",
  optional: true,
  implemented: true,
  commandHint: "GitHub Copilot /copilot_internal/user",
  launchCmd: ["gh", "copilot"],
  async fetch({ exec, machine, profile, includeIdentity = false }) {
    const env = { ...(profile?.env || {}) };
    if (profile?.configDir && !env.COPILOT_CONFIG_DIR) {
      env.COPILOT_CONFIG_DIR = profile.configDir;
    }

    const cleanedEnv = cleanProfileEnv(env, { provider: "copilot" }).env || {};
    const explicitToken = ["COPILOT_TOKEN", "GITHUB_TOKEN", "GH_TOKEN"].some((key) => Object.hasOwn(cleanedEnv, key));
    const res = await runPython(exec, machine, COPILOT_FETCH_SCRIPT, [includeIdentity ? "1" : "0", explicitToken ? "1" : "0"], 15000, env);
    if (res.code !== 0) throw helperExitError(res, "Copilot");
    const payload = parseJsonPayload(res.stdout, "copilot usage");
    if (!payload.ok && payload.status === 429) {
      const err = new Error("GitHub Copilot API rate-limited (429) — backing off automatically.");
      err.rateLimited = true;
      if (typeof payload.retryAfterSec === "number" && payload.retryAfterSec > 0) err.retryAfterSec = payload.retryAfterSec;
      throw err;
    }
    if (!payload.ok) {
      throw new Error(payload.error || "GitHub Copilot not configured");
    }
    const snap = normalizeCopilot(payload.data, machine);
    snap.profileId = profile?.id || "default";
    if (profile?.label) snap.profileLabel = profile.label;
    return snap;
  },
};
