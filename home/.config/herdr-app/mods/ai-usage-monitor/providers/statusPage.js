import { parseJsonPayload, runPython, SAFE_HTTP_PY } from "./runtime.js";

// Passively checks official public Statuspage v2 JSON feeds for enabled providers
// so upstream incidents/outages are surfaced alongside quota readings.
export const STATUS_FEEDS = {
  claude: "https://status.anthropic.com/api/v2/status.json",
  codex: "https://status.openai.com/api/v2/status.json",
  "openai-api": "https://status.openai.com/api/v2/status.json",
  copilot: "https://www.githubstatus.com/api/v2/status.json",
  cursor: "https://status.cursor.com/api/v2/status.json",
};

const STATUS_CHECK_SCRIPT = `${SAFE_HTTP_PY}
ALLOWED_HOSTS = {"status.anthropic.com", "status.openai.com", "www.githubstatus.com", "status.cursor.com"}

import concurrent.futures, json, sys, urllib.request

urls = json.loads(sys.argv[1])

def fetch_one(url):
    req = urllib.request.Request(
        url,
        headers={"Accept": "application/json", "User-Agent": "ai-usage-monitor/1.0"},
    )
    try:
        with safe_urlopen(req, timeout=5) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            st = body.get("status") or {}
            ind = str(st.get("indicator") or "none").lower()
            desc = str(st.get("description") or "").strip()
            return url, {"indicator": ind, "description": desc}
    except Exception:
        return url, None

out = {}
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    for url, res in pool.map(fetch_one, urls):
        if res is not None:
            out[url] = res

print(json.dumps({"ok": True, "statuses": out}))
`;

export async function fetchProviderIncidents({ exec, providerIds }) {
  const urlToProviders = new Map();
  for (const pid of providerIds || []) {
    const url = STATUS_FEEDS[pid];
    if (!url) continue;
    const list = urlToProviders.get(url) || [];
    list.push(pid);
    urlToProviders.set(url, list);
  }
  const uniqueUrls = [...urlToProviders.keys()];
  if (uniqueUrls.length === 0) return {};

  // Status feeds are public internet endpoints; always fetch locally from the Herdr host.
  const res = await runPython(
    exec,
    null,
    STATUS_CHECK_SCRIPT,
    [JSON.stringify(uniqueUrls)],
    10000,
  );
  if (res.code !== 0) return {};
  const payload = parseJsonPayload(res.stdout, "provider status");
  const byUrl = payload.statuses || {};
  const now = Date.now();
  const byProvider = {};

  for (const [url, pids] of urlToProviders.entries()) {
    const st = byUrl[url];
    if (!st) continue;
    for (const pid of pids) {
      byProvider[pid] = {
        indicator: st.indicator || "none",
        description: st.description || "",
        fetchedAt: now,
      };
    }
  }
  return byProvider;
}
