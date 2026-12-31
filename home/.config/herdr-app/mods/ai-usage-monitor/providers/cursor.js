import { cleanProfileEnv } from "./accounts.js";
import { clampFraction, formatPercent, parseResetTime } from "../format.js";
import { parseJsonPayload, runPython, SAFE_HTTP_PY } from "./runtime.js";
import { helperExitError, providerPayloadError } from "./runtime.js";

// Reads Cursor's local access token (read-only from state.vscdb) and queries
// Cursor's /api/usage endpoint for monthly fast/premium request quotas.
const CURSOR_FETCH_SCRIPT = `${SAFE_HTTP_PY}
ALLOWED_HOSTS = {"www.cursor.com"}

import base64, contextlib, json, os, sqlite3, stat, sys, urllib.parse, urllib.request, urllib.error

home = os.path.expanduser("~")
custom_dir = (os.environ.get("CURSOR_CONFIG_DIR") or "").strip()

db_candidates = []
if custom_dir:
    c = os.path.expanduser(custom_dir)
    if os.path.isfile(c):
        db_candidates.append(c)
    else:
        db_candidates.append(os.path.join(c, "User", "globalStorage", "state.vscdb"))
        db_candidates.append(os.path.join(c, "state.vscdb"))
else:
    if sys.platform == "darwin":
        db_candidates.append(os.path.join(home, "Library", "Application Support", "Cursor", "User", "globalStorage", "state.vscdb"))
    else:
        db_candidates.append(os.path.join(home, ".config", "Cursor", "User", "globalStorage", "state.vscdb"))

include_identity = len(sys.argv) > 1 and sys.argv[1] == "1"
explicit_token = len(sys.argv) > 2 and sys.argv[2] == "1"
token = (os.environ.get("CURSOR_ACCESS_TOKEN") or "").strip() if (explicit_token or not custom_dir) else ""
email = None

def is_regular(path):
    try:
        return stat.S_ISREG(os.lstat(path).st_mode)
    except OSError:
        return False

def ro_uri(path):
    # Percent-encode the path so "?", "#" or "%" in a folder name can't be read
    # as URI query/fragment syntax (which could drop mode=ro).
    return "file:" + urllib.parse.quote(os.path.abspath(path), safe="/") + "?mode=ro"

ITEM_SQL = "SELECT value FROM ItemTable WHERE key = ?"

if not token:
    for db_path in db_candidates:
        if not is_regular(db_path):
            continue
        try:
            with contextlib.closing(sqlite3.connect(ro_uri(db_path), uri=True, timeout=3)) as conn:
                cur = conn.cursor()
                row = cur.execute(ITEM_SQL, ("cursorAuth/accessToken",)).fetchone()
                if row and row[0]:
                    token = str(row[0]).strip()
                if include_identity:
                    erow = cur.execute(ITEM_SQL, ("cursorAuth/cachedEmail",)).fetchone()
                    if erow and erow[0]:
                        email = str(erow[0]).strip()
            if token:
                break
        except Exception:
            pass

if not token:
    print(json.dumps({"ok": False, "error": "Cursor login not found (sign in to Cursor first)."}))
    sys.exit(0)

# Extract sub (user id) from JWT payload for the WorkosCursorSessionToken cookie.
user_id = None
try:
    parts = token.split(".")
    if len(parts) >= 2:
        pad = parts[1] + "=" * (-len(parts[1]) % 4)
        claims = json.loads(base64.urlsafe_b64decode(pad))
        sub = claims.get("sub") or ""
        if "|" in sub:
            user_id = sub.split("|", 1)[1]
        elif sub:
            user_id = sub
        if include_identity and not email and claims.get("email"):
            email = claims.get("email")
except Exception:
    pass

headers = {
    "Accept": "application/json",
    "User-Agent": "ai-usage-monitor/1.0",
    "Authorization": f"Bearer {token}",
}
if user_id:
    # The subject comes from an unverified token: encode it so it can't add
    # cookie attributes or query parameters.
    headers["Cookie"] = "WorkosCursorSessionToken=" + urllib.parse.quote(user_id, safe="") + "%3A%3A" + urllib.parse.quote(token, safe=".-_~")

url = "https://www.cursor.com/api/usage"
if user_id:
    url += "?" + urllib.parse.urlencode({"user": user_id})

def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None

# Only request pools and the month start leave this host.
def project(d):
    if not isinstance(d, dict):
        return {}
    out = {}
    if isinstance(d.get("startOfMonth"), str):
        out["startOfMonth"] = d["startOfMonth"][:64]
    for k, v in d.items():
        if isinstance(v, dict) and isinstance(k, str) and len(k) <= 64:
            out[k] = {"numRequests": _num(v.get("numRequests")), "maxRequestUsage": _num(v.get("maxRequestUsage"))}
    return out

req = urllib.request.Request(url, headers=headers)
try:
    with safe_urlopen(req, timeout=12) as resp:
        data = project(json.loads(resp.read().decode("utf-8")))
        print(json.dumps({"ok": True, "email": email if include_identity else None, "data": data}))
except urllib.error.HTTPError as e:
    print(json.dumps(http_failure("Cursor usage API", e)))
except ValueError:
    print(json.dumps({"ok": False, "error": "Cursor usage request refused or returned invalid JSON"}))
except Exception:
    print(json.dumps({"ok": False, "error": "Couldn't reach the Cursor usage API (network error)"}))
`;

function normalizeCursor(payload, machine) {
  const now = Date.now();
  const data = payload.data || {};
  const startMs = parseResetTime(data.startOfMonth);
  let resetMs = null;
  if (startMs) {
    const d = new Date(startMs);
    const targetMonth = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(targetMonth);
    const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, lastDay));
    resetMs = d.getTime();
  }

  const buckets = [];
  let lowestRemaining = 1;
  let primarySummary = null;

  for (const [modelKey, info] of Object.entries(data)) {
    if (!info || typeof info !== "object") continue;
    const used = Number(info.numRequests ?? 0);
    const max = Number(info.maxRequestUsage ?? 0);
    if (!Number.isFinite(max) || max <= 0) continue;
    const rem = Math.max(0, max - used);
    const frac = clampFraction(rem / max);
    if (frac < lowestRemaining) lowestRemaining = frac;
    if (!primarySummary) primarySummary = `${rem}/${max}`;
    buckets.push({
      id: `cur-${modelKey}`,
      name: modelKey.replace(/-/g, " ").toUpperCase(),
      window: "monthly",
      remainingFraction: frac,
      resetMs: resetMs && resetMs > now ? resetMs : null,
      description: `${rem} / ${max} requests left`,
    });
  }

  if (buckets.length === 0) {
    throw new Error("No Cursor request pools returned for this account.");
  }

  return {
    providerId: "cursor",
    machine: machine || null,
    account: {
      email: payload.email || null,
      label: null,
      plan: "Cursor",
    },
    fetchedAt: now,
    lowestRemaining,
    nextResetMs: resetMs && resetMs > now ? resetMs : null,
    summary: formatPercent(lowestRemaining),
    note: "Read-only query to Cursor's /api/usage using your local Cursor desktop login token.",
    credits: {
      label: "REQUESTS LEFT",
      display: primarySummary || formatPercent(lowestRemaining),
      sub: "Monthly fast requests",
    },
    groups: [
      {
        id: "cursor-usage",
        name: "Cursor Monthly Requests",
        description: "Premium fast request pools",
        lowestRemaining,
        buckets,
      },
    ],
  };
}

export const cursorProvider = {
  id: "cursor",
  code: "CUR",
  name: "Cursor",
  shortName: "Cursor",
  subtitle: "Cursor AI Subscription",
  optional: true,
  implemented: true,
  commandHint: "Cursor /api/usage",
  launchCmd: ["cursor"],
  async fetch({ exec, machine, profile, includeIdentity = false }) {
    const env = { ...(profile?.env || {}) };
    if (profile?.configDir && !env.CURSOR_CONFIG_DIR) {
      env.CURSOR_CONFIG_DIR = profile.configDir;
    }

    const cleanedEnv = cleanProfileEnv(env, { provider: "cursor" }).env || {};
    const explicitToken = Object.hasOwn(cleanedEnv, "CURSOR_ACCESS_TOKEN");
    const res = await runPython(exec, machine, CURSOR_FETCH_SCRIPT, [includeIdentity ? "1" : "0", explicitToken ? "1" : "0"], 15000, env);
    if (res.code !== 0) throw helperExitError(res, "Cursor");
    const payload = parseJsonPayload(res.stdout, "cursor usage");
    if (!payload.ok) {
      throw providerPayloadError(payload, "Cursor not configured");
    }
    const snap = normalizeCursor(payload, machine);
    snap.profileId = profile?.id || "default";
    if (profile?.label) snap.profileLabel = profile.label;
    return snap;
  },
};
