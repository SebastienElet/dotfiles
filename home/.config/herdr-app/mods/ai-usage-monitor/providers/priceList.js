import { parseJsonPayload, runPython, SAFE_HTTP_PY, helperExitError } from "./runtime.js";

// Current API list prices from models.dev (an open, community-maintained model
// catalogue: https://github.com/sst/models.dev). Fetched on this computer at most
// once a day; the Anthropic, OpenAI and Google entries are kept as
// { modelId: [input, cacheRead, cacheWrite, output, tierAbove, tierRates] } in USD
// per million tokens, and the OpenRouter catalogue as
// { "vendor/model": [input, cacheRead, output] } for pricing local models against
// what the same weights would have cost through OpenRouter. Models it doesn't list
// fall back to the built-in table in localTokens.js (PRICING_PY).
export const PRICE_LIST_URL = "https://models.dev/api.json";
export const PRICE_LIST_SITE = "models.dev";
export const PRICE_SOURCES = [
  { id: "live", label: "models.dev" },
  { id: "builtin", label: "Built-in" },
];
/** When the built-in table was last checked against the providers' own pricing pages. */
export const BUILTIN_PRICES_CHECKED = "3 Dec 2026";
export const PRICE_REFRESH_MS = 24 * 3600 * 1000;
export const PRICE_RETRY_MS = 3 * 3600 * 1000;

const PRICE_LIST_SCRIPT = `${SAFE_HTTP_PY}
ALLOWED_HOSTS = {"models.dev"}

import gzip, io, json, re, sys, urllib.error, urllib.request

MAX_PRICE_BYTES = 40 * 1024 * 1024
req_in = json.loads(sys.argv[1])
headers = {"Accept": "application/json", "Accept-Encoding": "gzip", "User-Agent": "ai-usage-monitor"}
etag_in = req_in.get("etag")
if isinstance(etag_in, str):
    etag_clean = re.sub(r"[\\x00-\\x1f\\x7f]+", "", etag_in).strip()[:256]
    if etag_clean:
        headers["If-None-Match"] = etag_clean
try:
    with safe_urlopen(urllib.request.Request(req_in["url"], headers=headers), timeout=20) as resp:
        body = resp.read(MAX_PRICE_BYTES + 1)
        if len(body) > MAX_PRICE_BYTES:
            raise SystemExit("price list response too large")
        if (resp.headers.get("Content-Encoding") or "").lower() == "gzip":
            with gzip.GzipFile(fileobj=io.BytesIO(body)) as gz:
                body = gz.read(MAX_PRICE_BYTES + 1)
            if len(body) > MAX_PRICE_BYTES:
                raise SystemExit("price list decompressed payload too large")
        etag = resp.headers.get("ETag") or ""
except urllib.error.HTTPError as e:
    if e.code == 304:
        print(json.dumps({"ok": True, "notModified": True}))
        sys.exit(0)
    raise

data = json.loads(body.decode("utf-8"))

def num(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    return float(v) if 0 <= v <= 1000 else None

def rates(c):
    i, o = num(c.get("input")), num(c.get("output"))
    if i is None or o is None or (i == 0 and o == 0):
        return None
    cr = num(c.get("cache_read"))
    cw = num(c.get("cache_write"))
    return [i, i if cr is None else cr, i if cw is None else cw, o]

def catalog(prov):
    return ((data.get(prov) or {}).get("models") or {})

prices = {}
for prov in ("anthropic", "openai", "google"):
    models = catalog(prov)
    for mid, m in models.items():
        cost = m.get("cost") if isinstance(m, dict) else None
        if not isinstance(cost, dict):
            continue
        base = rates(cost)
        if not base:
            continue
        row = base + [0, None]
        tiers = cost.get("tiers")
        for tier in (tiers if isinstance(tiers, list) else []):
            if not isinstance(tier, dict):
                continue
            t = tier.get("tier") if isinstance(tier.get("tier"), dict) else {}
            size, tr = t.get("size"), rates(tier)
            if t.get("type") == "context" and isinstance(size, int) and not isinstance(size, bool) and size > 0 and tr:
                row[4], row[5] = size, tr
                break
        prices[str(mid).lower()] = row

# OpenRouter: one route per model, ids shaped "vendor/model[:suffix]".
openrouter = {}
for mid, m in catalog("openrouter").items():
    cost = m.get("cost") if isinstance(m, dict) else None
    if not isinstance(cost, dict):
        continue
    i, o = num(cost.get("input")), num(cost.get("output"))
    if i is None or o is None or i <= 0 or o <= 0:
        continue
    cr = num(cost.get("cache_read"))
    openrouter[str(mid).lower()] = [i, i if cr is None else cr, o]

if len(prices) < 20:
    raise SystemExit("price list looks incomplete (%d models)" % len(prices))
print(json.dumps({"ok": True, "etag": etag, "prices": prices, "openRouter": openrouter}))
`;

/**
 * Fetches the price list. Resolves { notModified: true } when the cached copy
 * (named by `etag`) is current, else { etag, prices, openRouter, count }.
 */
export async function fetchPriceList({ exec, etag = "" }) {
  // A public catalogue: always fetched locally, never on a remote machine.
  const res = await runPython(exec, null, PRICE_LIST_SCRIPT, [JSON.stringify({ url: PRICE_LIST_URL, etag })], 30000);
  if (res.code !== 0) {
    throw helperExitError(res, "Price list");
  }
  const payload = parseJsonPayload(res.stdout, "price list");
  if (payload.notModified) return { notModified: true };
  const prices = payload.prices && typeof payload.prices === "object" ? payload.prices : {};
  const openRouter = payload.openRouter && typeof payload.openRouter === "object" ? payload.openRouter : {};
  return { etag: payload.etag || "", prices, openRouter, count: Object.keys(prices).length };
}

/** One line for Settings: where cost figures come from right now. */
function ago(ms, now) {
  if (!ms) return "never";
  const mins = Math.max(0, Math.floor((now - ms) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return hrs < 48 ? `${hrs}h ago` : `${Math.floor(hrs / 24)}d ago`;
}

export function priceSourceSummary(source, cache, now = Date.now()) {
  const builtin = `Built-in table, checked ${BUILTIN_PRICES_CHECKED}.`;
  if (source === "builtin") return `${builtin} No price list is downloaded.`;
  const age = (ms) => ago(ms, now);
  if (cache?.prices && cache.count > 0) {
    const fail = cache.error ? ` Last check failed ${age(cache.checkedAt)}; keeping this copy.` : "";
    return `${PRICE_LIST_SITE}: ${cache.count} Anthropic, OpenAI and Google models, updated ${age(cache.fetchedAt)}. Others use the built-in table (checked ${BUILTIN_PRICES_CHECKED}).${fail}`;
  }
  if (cache?.error) return `Couldn't reach ${PRICE_LIST_SITE} (${age(cache.checkedAt)}). ${builtin}`;
  return `Downloading prices from ${PRICE_LIST_SITE}… ${builtin}`;
}
