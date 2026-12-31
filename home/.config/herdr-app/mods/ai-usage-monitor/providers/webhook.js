// Optional opt-in HTTPS webhook alert delivery (ntfy, Slack, Discord, generic JSON).
// URL comes from ~/.config/herdr-app/ai-usage-accounts.json ("webhook": { "url": ..., "format": "auto" })
// and may be a plain https:// URL or a credential reference ({ file }, { fromEnv }, { keychain }).
//
// The secret URL never leaves the helper: the mod keeps only a summary (see
// parseWebhookConfig), and the helper below reads the accounts file itself on
// this computer. It enforces HTTPS, refuses redirects and proxies, sends only to
// the built-in services on port 443 or (for any other host) to a public address
// checked at connect time, unless "allowPrivateNetwork": true opts in. Payloads
// are plain text: no Discord mentions, no Slack markup, no header control chars.
import { runPython, parseJsonPayload } from "./runtime.js";
import { PROFILE_ENV_PY, WEBHOOK_SERVICES } from "./accounts.js";

const WEBHOOK_SCRIPT = `${PROFILE_ENV_PY}
import ipaddress, json, os, re, socket, stat, subprocess, sys
import http.client, urllib.error, urllib.parse, urllib.request

SERVICES = json.loads(sys.argv[2])

def out(obj):
    print(json.dumps(obj))
    sys.exit(0)

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise urllib.error.HTTPError(req.full_url, code, "refused redirect", headers, fp)

def host_matches(host, domain):
    host = host.lower().rstrip(".")
    return host == domain or host.endswith("." + domain)

def service_for(host):
    for svc in SERVICES:
        for d in svc["hosts"]:
            if host_matches(host, d):
                return svc["id"]
    return None

ALLOW_PRIVATE = False

class BlockedAddress(OSError):
    pass

NAT64 = ipaddress.ip_network("64:ff9b::/96")
NAT64_LOCAL = ipaddress.ip_network("64:ff9b:1::/48")

def embedded_ipv4(ip):
    # IPv4 addresses carried inside an IPv6 one (mapped, 6to4, Teredo, NAT64):
    # each must pass the same check, or a private address could hide inside.
    out = []
    if ip.version != 6:
        return out
    if ip.ipv4_mapped:
        out.append(ip.ipv4_mapped)
    if ip.sixtofour:
        out.append(ip.sixtofour)
    if ip.teredo:
        out.extend(ip.teredo)
    if ip in NAT64 or ip in NAT64_LOCAL:
        out.append(ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF))
    return out

PLATFORM_ADDRESSES = {ipaddress.ip_address(s) for s in
                      ("168.63.129.16", "100.100.100.200", "fd00:ec2::254", "fd20:ce::254")}

def single_allowed(ip):
    # Link-local (incl. the 169.254.169.254 cloud metadata service) is never allowed.
    if ip in PLATFORM_ADDRESSES or ip.is_unspecified or ip.is_multicast or ip.is_link_local:
        return False
    if ALLOW_PRIVATE:
        return True
    return ip.is_global and not ip.is_reserved and not ip.is_link_local and not ip.is_loopback and not ip.is_private

def address_allowed(ip):
    inner = embedded_ipv4(ip)
    if ip.version == 6 and ip.ipv4_mapped:
        return single_allowed(ip.ipv4_mapped)
    return single_allowed(ip) and all(single_allowed(v4) for v4 in inner)

class _CheckedHTTPSConnection(http.client.HTTPSConnection):
    """Resolves the host, refuses disallowed addresses, then connects to the
    checked address itself (so DNS can't change between check and connect)."""
    def connect(self):
        last = None
        for fam, kind, proto, _, sa in socket.getaddrinfo(self.host, self.port, 0, socket.SOCK_STREAM):
            try:
                ip = ipaddress.ip_address(sa[0].split("%")[0])
            except ValueError:
                continue
            if not address_allowed(ip):
                last = BlockedAddress("blocked address")
                continue
            sock = socket.socket(fam, kind, proto)
            sock.settimeout(self.timeout)
            try:
                sock.connect(sa)
            except OSError as e:
                sock.close()
                last = e
                continue
            self.sock = self._context.wrap_socket(sock, server_hostname=self.host)
            return
        raise last or OSError("no address")

class _CheckedHTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(_CheckedHTTPSConnection, req)

# ProxyHandler({}) ignores *_proxy variables: a proxy would bypass the address check.
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _CheckedHTTPSHandler(), _NoRedirect)

CONTROL = re.compile(r"[\\x00-\\x1f\\x7f\\u2028\\u2029]+")

def clean(text, limit):
    s = CONTROL.sub(" ", str(text or ""))
    s = re.sub(r"[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+", "<email>", s)
    s = re.sub(r"\\b\\d{1,3}(?:\\.\\d{1,3}){3}\\b", "<ip>", s)
    s = re.sub(r"(?<![\\w:])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?![\\w:])", lambda m: m.group(0) if re.fullmatch(r"\\d{1,2}(?::\\d{2}){1,2}", m.group(0)) else "<ip>", s)
    s = re.sub(r"\\b[\\w-]+(?:\\.[\\w-]+)*\\.(?:ts\\.net|local|lan|internal|home\\.arpa)\\b", "<host>", s, flags=re.I)
    s = re.sub(r'/(?:Users|home|var/home)/[^/\\s"\\']+|/root(?=/|\\b)', "~", s)
    return re.sub(r" {2,}", " ", s).strip()[:limit]

def resolve_url(raw):
    if isinstance(raw, str):
        return raw
    if isinstance(raw, dict):
        kinds = [k for k in ("file", "fromEnv", "keychain") if isinstance(raw.get(k), str) and raw[k].strip()]
        if len(kinds) == 1:
            target = raw[kinds[0]].strip()
            return resolve_reference(kinds[0], target, dict(os.environ), os.path.expanduser("~"), 4096)
        raise ValueError()
    return ""

req_data = json.loads(sys.argv[1])
try:
    path = req_data["configPath"]
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as fh:
        if not stat.S_ISREG(os.fstat(fh.fileno()).st_mode):
            raise ValueError()
        data = fh.read(1048577)
    if len(data) > 1048576:
        raise ValueError()
    hook = json.loads(data).get("webhook")
except Exception:
    out({"ok": False, "error": "Could not read the webhook settings."})
if not isinstance(hook, dict):
    out({"ok": False, "error": "No webhook configured."})
try:
    url = resolve_url(hook.get("url"))
except Exception:
    print("Webhook reference unavailable.", file=sys.stderr)
    sys.exit(78)
if not url or any(c.isspace() or unicodedata.category(c) in ("Cc", "Cf") for c in url):
    out({"ok": False, "error": "Webhook URL is not valid."})
ALLOW_PRIVATE = hook.get("allowPrivateNetwork") is True

try:
    u = urllib.parse.urlsplit(url)
    port = u.port
except ValueError:
    out({"ok": False, "error": "Webhook URL is not valid."})
if u.scheme != "https" or not u.hostname or u.username is not None or u.password is not None or u.fragment:
    out({"ok": False, "error": "Webhook URL must be HTTPS."})
host = u.hostname.lower()
svc = service_for(host)
if svc and port not in (None, 443):
    out({"ok": False, "error": "Built-in webhook services must use port 443."})

fmt = str(hook.get("format") or "auto").lower()
if fmt not in ("auto", "ntfy", "slack", "discord", "json"):
    fmt = "auto"
if fmt == "auto":
    fmt = svc or "json"

title = clean(req_data.get("title") or "AI Usage Monitor", 200)
body = clean(req_data.get("body") or "", 1500)
level = str(req_data.get("level") or "info")
level = level if level in ("info", "success", "warning", "error") else "info"
event = re.sub(r"[^a-z0-9_-]", "", str(req_data.get("event") or "alert").lower())[:32] or "alert"

def slack_escape(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

headers = {"User-Agent": "ai-usage-monitor/1.0"}
def discord_escape(s):
    # Plain text: no masked links, formatting, quotes or spoilers.
    return re.sub(r"([\\\\*_~\\x60|>\\[\\]()#<:-])", r"\\\\\\1", s)

if fmt == "discord":
    payload = json.dumps({
        "content": discord_escape((title + "\\n" + body).strip()),
        "allowed_mentions": {"parse": []},
    }).encode("utf-8")
    headers["Content-Type"] = "application/json"
elif fmt == "slack":
    payload = json.dumps({"text": slack_escape((title + "\\n" + body).strip()), "mrkdwn": False}).encode("utf-8")
    headers["Content-Type"] = "application/json"
elif fmt == "ntfy":
    payload = (body or title).encode("utf-8")
    headers["Title"] = title[:120].encode("ascii", "replace").decode("ascii")
    headers["Priority"] = "high" if level in ("error", "warning") else "default"
    headers["Content-Type"] = "text/plain; charset=utf-8"
else:
    payload = json.dumps({
        "source": "ai-usage-monitor",
        "event": event,
        "level": level,
        "title": title,
        "body": body,
    }).encode("utf-8")
    headers["Content-Type"] = "application/json"

try:
    http_req = urllib.request.Request(url, data=payload, headers=headers, method="POST")
    with opener.open(http_req, timeout=8) as resp:
        code = getattr(resp, "status", 200)
        out({"ok": 200 <= code < 300, "status": code, "format": fmt})
except urllib.error.HTTPError as e:
    out({"ok": False, "error": "HTTP " + str(int(e.code))})
except urllib.error.URLError as e:
    if isinstance(getattr(e, "reason", None), BlockedAddress):
        out({"ok": False, "error": "Refused: the webhook host is on a private network (set allowPrivateNetwork to allow it)."})
    out({"ok": False, "error": "Webhook request failed."})
except BlockedAddress:
    out({"ok": False, "error": "Refused: the webhook host is on a private network (set allowPrivateNetwork to allow it)."})
except Exception:
    out({"ok": False, "error": "Webhook request failed."})
`;

const SERVICE_NAMES = Object.fromEntries(WEBHOOK_SERVICES.map((s) => [s.id, s.name]));
const SOURCE_LABELS = { url: "URL in settings file", file: "file ref", fromEnv: "env ref", keychain: "keychain ref" };

/** Safe label for a configured webhook (from parseWebhookConfig): no host, path or reference target. */
export function describeWebhookTarget(webhook) {
  if (!webhook || !webhook.configured) return null;
  const where = webhook.service ? SERVICE_NAMES[webhook.service] || "Custom HTTPS endpoint" : null;
  const source = SOURCE_LABELS[webhook.source] || "configured";
  return `${where ? `${where}, ` : ""}${source} (${webhook.format || "auto"})`;
}

/**
 * Sends one alert. `configPath` is the accounts file on this computer; the
 * helper reads the webhook URL from it, so the secret never passes through here.
 */
export async function sendWebhookAlert({ exec, configPath, event, title, body = "", level = "info" }) {
  if (!configPath) return { ok: false, error: "No webhook configured." };
  const services = WEBHOOK_SERVICES.map(({ id, hosts }) => ({ id, hosts }));
  const res = await runPython(
    exec,
    null,
    WEBHOOK_SCRIPT,
    [JSON.stringify({ configPath, event, title, body, level }), JSON.stringify(services)],
    12000,
  );
  if (res.code === 78) return { ok: false, error: "Webhook reference unavailable." };
  if (res.code !== 0) {
    return { ok: false, error: "Webhook helper failed." };
  }
  return parseJsonPayload(res.stdout, "webhook");
}
