import { cleanProfileEnv, encodeProfileEnv, PROFILE_ENV_PY, PROFILE_EXEC_PY } from "./accounts.js";
export { CREDENTIAL_FILE_MAX_BYTES } from "./accounts.js";

/**
 * Runs python3, then /usr/bin/python3 when python3 can't be found: either the
 * exec rejects (Herdr) or it reports the shell's "not found" code 127 (the CLI).
 */
async function execPython(exec, rawArgs, opts) {
  // -I (isolated): no script/current folder on sys.path, no PYTHON* variables,
  // no user site-packages, so a stray json.py in the cwd can't be imported.
  const args = ["-I", ...rawArgs];
  try {
    const res = await exec("python3", args, opts);
    if (res?.code !== 127) return res;
  } catch {
    // Fall through to the absolute path.
  }
  return exec("/usr/bin/python3", args, opts);
}

/**
 * Python prelude for provider scripts that send a credential. Each script sets
 * ALLOWED_HOSTS; safe_urlopen() refuses anything that isn't HTTPS to one of
 * them and never follows a redirect (urllib would forward the Authorization
 * header to the new host). pick_region() chooses one regional endpoint from
 * *_REGION (or a *_BASE_URL that must be one of the known ones), so a key is
 * never retried against a second origin.
 */
export const SAFE_HTTP_PY = `
import json as _json, os as _os, stat as _stat, sys as _sys
import urllib.error as _ue, urllib.parse as _up, urllib.request as _ur

def read_small_file(path, limit=65536):
    # Regular files only: never follows a final symlink, never blocks on a FIFO or device, and refuses huge files.
    try:
        fd = _os.open(path, _os.O_RDONLY | getattr(_os, "O_NOFOLLOW", 0) | getattr(_os, "O_NONBLOCK", 0))
    except OSError:
        return None
    try:
        if not _stat.S_ISREG(_os.fstat(fd).st_mode):
            return None
        data = _os.read(fd, limit + 1)
        return None if len(data) > limit else data.decode("utf-8", "ignore")
    except OSError:
        return None
    finally:
        _os.close(fd)

class _NoRedirect(_ur.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise _ue.HTTPError(req.full_url, code, "refused redirect to " + (_up.urlsplit(newurl).hostname or "?"), headers, fp)

def _proxy_handler():
    # HTTPS through a proxy is a CONNECT tunnel: the proxy sees the provider's
    # host name, never the credential or the reply. AI_USAGE_PROXY=off (in a
    # profile's env, or Herdr's environment) connects directly instead. Only
    # an http(s) proxy for https is used: no plaintext or SOCKS hop.
    if (_os.environ.get("AI_USAGE_PROXY") or "").strip().lower() == "off":
        return _ur.ProxyHandler({})
    proxy = _ur.getproxies().get("https")
    if not proxy or _up.urlsplit(proxy).scheme not in ("http", "https"):
        return _ur.ProxyHandler({})
    return _ur.ProxyHandler({"https": proxy})

_opener = _ur.build_opener(_proxy_handler(), _NoRedirect)

def safe_urlopen(req, timeout=12):
    u = _up.urlsplit(req.full_url)
    host = (u.hostname or "").lower()
    if u.scheme != "https" or host not in ALLOWED_HOSTS or u.port not in (None, 443):
        raise ValueError("refused request to " + u.scheme + "://" + host + ": not an approved HTTPS endpoint")
    return _opener.open(req, timeout=timeout)

def http_failure(name, error):
    result = {"ok": False, "status": error.code, "error": safe_error(name, error)}
    if error.code == 429:
        import email.utils, time
        try:
            value = error.headers.get("Retry-After", "").strip()
            result["retryAfterSec"] = int(value) if value.isascii() and value.isdigit() else max(0, email.utils.parsedate_to_datetime(value).timestamp() - time.time())
        except (AttributeError, ValueError, TypeError, OverflowError):
            pass
    return result

def safe_error(name, e):
    # Fixed text only: exception messages can quote request headers (a bad key
    # with a newline ends up in http.client's ValueError) or upstream bodies.
    if isinstance(e, _ue.HTTPError):
        return name + " returned HTTP " + str(int(e.code))
    if isinstance(e, _ue.URLError) or isinstance(e, OSError):
        return name + ": network error"
    if isinstance(e, _json.JSONDecodeError):
        return name + ": unexpected response"
    if isinstance(e, ValueError):
        return name + ": request refused (not an approved endpoint, or an invalid credential)"
    return name + ": request failed"

def pick_region(prefix, regions, path):
    region = (_os.environ.get(prefix + "_REGION") or "").strip().lower()
    base = (_os.environ.get(prefix + "_BASE_URL") or "").strip().rstrip("/")
    if base:
        match = [k for k, v in regions.items() if v == base]
        if not match:
            print(_json.dumps({"ok": False, "error": prefix + "_BASE_URL must be one of " + ", ".join(regions.values()) + " (or set " + prefix + "_REGION)."}))
            _sys.exit(0)
        region = match[0]
    region = region or "global"
    if region not in regions:
        print(_json.dumps({"ok": False, "error": prefix + "_REGION must be one of: " + ", ".join(regions)}))
        _sys.exit(0)
    return regions[region] + path
`;

export function parseJsonPayload(stdout, label = "command") {
  const trimmed = (stdout ?? "").trim();
  if (!trimmed) throw new Error(`Empty output from ${label}`);
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error(`Could not parse JSON response from ${label}`);
  }
}

/** Resolves the CLI in its login shell before applying profile overrides. */
export async function runCli(exec, machine, binary, args, timeout = 30000, env = null, project = null) {
  const opts = { timeout, ...(machine ? { on: machine } : {}) };
  const encoded = encodeProfileEnv(cleanProfileEnv(env).env);
  if (!encoded.length && !project) {
    try {
      const result = await exec(binary, args, opts);
      if (result.code !== 127) return result;
    } catch {
      // Try the login shell's search path.
    }
  }
  const shell = 'bin="$1"; shift; resolved=$(command -v "$bin") || ' +
    'for dir in "$HOME/.local/bin" /opt/homebrew/bin /usr/local/bin; do ' +
    'if [ -x "$dir/$bin" ]; then resolved="$dir/$bin"; break; fi; done; ' +
    'case "$resolved" in /*) ;; *) exit 127 ;; esac; ' +
    'if [ "$1" = direct ]; then shift; shift; exec "$resolved" "$@"; fi; ' +
    'count="$1"; script="$2"; shift 2; py=$(command -v python3) || py=/usr/bin/python3; ' +
    'exec "$py" -I -c "$script" "$count" "$@" "$resolved"';
  const count = encoded.length || project ? String(encoded.length / 2) : "direct";
  const script = project ? PROFILE_ENV_PY + `
import json, re
argv = profile_args()
binary = argv.pop()
try:
    result = subprocess.run([binary] + argv, stdin=subprocess.DEVNULL, capture_output=True, timeout=${Math.max(1, (timeout - 1000) / 1000)})
except (OSError, subprocess.TimeoutExpired):
    sys.exit(1)
if result.returncode:
    if re.search(rb"\\b429\\b|too many requests", result.stderr + result.stdout, re.I):
        print("HTTP 429", file=sys.stderr)
    sys.exit(1)
if len(result.stdout) > 8 * 1024 * 1024:
    sys.exit(1)
${project}
try:
    text = result.stdout.decode("utf-8").strip()
    try:
        payload = json.loads(text)
    except ValueError:
        payload = json.loads(text[text.index("{"):text.rindex("}") + 1])
    if isinstance(payload, dict):
        status = payload.get("status")
        reason = payload.get("error")
        if status in (429, "429") or (isinstance(reason, str) and re.search(r"\\b429\\b|too many requests|rate.limit", reason, re.I)):
            print("HTTP 429", file=sys.stderr)
            sys.exit(1)
    print(json.dumps(project(payload), allow_nan=False))
except (ValueError, AttributeError, TypeError):
    sys.exit(1)
` : PROFILE_EXEC_PY;
  return exec("/bin/sh", ["-lc", shell, "--", binary, count, script, ...encoded, ...args], opts);
}

export async function runPython(exec, machine, script, args = [], timeout = 25000, env = null) {
  const opts = { timeout, ...(machine ? { on: machine } : {}) };
  const encoded = encodeProfileEnv(cleanProfileEnv(env).env);
  if (!encoded.length) return execPython(exec, ["-c", script, ...args], opts);
  const wrapper = PROFILE_ENV_PY + `
sys.argv = profile_args()
source = sys.argv[0]
sys.argv[0] = "-c"
exec(compile(source, "<provider>", "exec"), {"__name__": "__main__"})
`;
  return execPython(exec, ["-c", wrapper, String(encoded.length / 2), ...encoded, script, ...args], opts);
}

export function providerPayloadError(payload, fallback) {
  const error = new Error(payload.error || fallback);
  if (payload.status === 429) {
    error.rateLimited = true;
    error.retryAfterSec = payload.retryAfterSec;
  }
  return error;
}

/** A helper exit as fixed text: never its stderr or stdout. */
export function helperExitError(res, name) {
  const line = String(res?.stderr || "")
    .split("\n")
    .map((l) => l.trim())
    .find((l) => /^Credential reference unavailable: [A-Za-z_][A-Za-z0-9_]*$/.test(l));
  if (res?.code === 78 && line) return new Error(line);
  if (res?.code === 124) return new Error(`${name} helper timed out`);
  if (res?.code === 127) return new Error(`${name} helper: python3 not found`);
  return new Error(`${name} helper exited with code ${res?.code}`);
}
