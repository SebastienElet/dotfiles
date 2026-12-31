import { accountIdentity, identitiesShown, machineName, redactText } from "../format.js";
// Multi-account profile discovery, persistence, and launch command helpers.
// User config lives at ~/.config/herdr-app/ai-usage-accounts.json (outside this repo).

const VALID_PROVIDERS = new Set([
  "antigravity",
  "claude",
  "grok",
  "codex",
  "copilot",
  "cursor",
  "opencode",
  "openrouter",
  "deepseek",
  "kimi",
  "zai",
  "minimax",
  "vercel-gateway",
  "openai-api",
  "ollama",
  "lmstudio",
]);

export const ACCOUNTS_FILENAME = "ai-usage-accounts.json";

// Stable opaque identifiers for storage, not a cryptographic anonymization boundary.
function opaque(text) {
  let a = 2166136261;
  let b = 5381;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619);
    b = Math.imul(b, 33) ^ text.charCodeAt(i);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/**
 * Key for per-machine telemetry kept in shared state (health, log stats,
 * in-flight leases): never the literal host name or address, which is only a
 * routing value and stays in the profile settings.
 */
export function machineStorageKey(machine) {
  return machine && machine !== "local" ? `host-${opaque(String(machine))}` : "local";
}

export function accountCacheKey(machine, providerId, profileId = "default") {
  const hostKey = machine ? `host-${opaque(String(machine))}` : "local";
  const profileKey = profileId && profileId !== "default" ? `profile-${opaque(profileId)}` : "default";
  return `${hostKey}::${providerId}::${profileKey}`;
}

/** Redacts identifying text in provider-supplied labels even when reports are manually masked. */
export function privateSnapshot(snapshot) {
  const redactFields = (value, fields) => {
    if (!value) return value;
    const safe = { ...value };
    for (const field of fields) {
      if (typeof safe[field] === "string") safe[field] = redactText(safe[field], true);
    }
    return safe;
  };
  return {
    ...redactFields(snapshot, ["summary", "note", "primaryLabel", "statusText"]),
    account: redactFields(snapshot.account, ["label", "plan"]),
    credits: redactFields(snapshot.credits, ["label", "display", "sub"]),
    groups: (snapshot.groups || []).map((group) => ({
      ...redactFields(group, ["id", "name", "description"]),
      buckets: (group.buckets || []).map((bucket) => redactFields(bucket, ["id", "window", "name", "description"])),
    })),
  };
}

function slugify(value, fallback) {
  const s = String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || fallback;
}

function basename(path) {
  if (!path) return "";
  const cleaned = String(path).replace(/\/+$/, "");
  const parts = cleaned.split("/");
  return parts[parts.length - 1] || cleaned;
}

function normalizeMachine(value) {
  if (value === undefined || value === null || value === "" || value === "local") {
    return null;
  }
  return String(value);
}

// ---------------------------------------------------------------------------
// Profile env: plain values for settings, references for secrets
// ---------------------------------------------------------------------------

const PROFILE_SETTINGS = new Set([
  "HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "COPILOT_CONFIG_DIR", "CURSOR_CONFIG_DIR",
  "OPENCODE_CONFIG_DIR", "OPENROUTER_CONFIG_DIR", "DEEPSEEK_CONFIG_DIR", "MOONSHOT_CONFIG_DIR",
  "ZAI_CONFIG_DIR", "MINIMAX_CONFIG_DIR", "VERCEL_AI_CONFIG_DIR", "OPENAI_CONFIG_DIR",
  "OPENAI_MONTHLY_BUDGET", "MOONSHOT_REGION", "MOONSHOT_BASE_URL", "ZAI_REGION", "ZAI_BASE_URL",
  "MINIMAX_REGION", "MINIMAX_BASE_URL", "OLLAMA_HOST", "LMSTUDIO_HOST", "AI_USAGE_PROXY",
]);
/** Settings that take one of a few words. */
const CHOICE_SETTINGS = { AI_USAGE_PROXY: new Set(["system", "off"]) };
const PROFILE_CREDENTIALS = new Set([
  "COPILOT_TOKEN", "GITHUB_TOKEN", "GH_TOKEN", "CURSOR_ACCESS_TOKEN", "OPENCODE_API_KEY",
  "OPENROUTER_API_KEY", "DEEPSEEK_API_KEY", "MOONSHOT_API_KEY", "KIMI_API_KEY",
  "ZAI_API_KEY", "ZHIPU_API_KEY", "MINIMAX_API_KEY", "AI_GATEWAY_API_KEY", "OPENAI_ADMIN_KEY",
]);

const PROVIDER_CREDENTIALS = {
  copilot: ["COPILOT_TOKEN", "GITHUB_TOKEN", "GH_TOKEN"],
  cursor: ["CURSOR_ACCESS_TOKEN"],
  opencode: ["OPENCODE_API_KEY"],
  openrouter: ["OPENROUTER_API_KEY"],
  deepseek: ["DEEPSEEK_API_KEY"],
  kimi: ["MOONSHOT_API_KEY", "KIMI_API_KEY"],
  zai: ["ZAI_API_KEY", "ZHIPU_API_KEY"],
  minimax: ["MINIMAX_API_KEY"],
  "vercel-gateway": ["AI_GATEWAY_API_KEY"],
  "openai-api": ["OPENAI_ADMIN_KEY"],
};

export function profileCredentialError(entry) {
  if (entry?.invalidEnv) return "Profile environment is invalid.";
  if (entry?.credentialError) return `Credential reference unavailable: ${entry.credentialError}`;
  if (entry?.invalidEndpoint) return "Local model server endpoint is invalid.";
  return null;
}

/** Diagnostic text safe to retain in Herdr shared state. */
export function describeProviderError(message) {
  const reference = /^Credential reference unavailable: ([A-Z_]+)$/.exec(message.trim())?.[1];
  if (message === "Local model server endpoint is invalid." || message === "Profile environment is invalid.") return message;
  if (PROFILE_CREDENTIALS.has(reference)) return `Credential reference unavailable: ${reference}`;
  if (/\b401\b|not authenticated|not signed in|not logged in/i.test(message)) return "Provider sign-in or credentials required.";
  if (/\b403\b|forbidden|access denied/i.test(message)) return "Provider denied access to usage data.";
  if (/not found|enoent|no such file|not enabled|not running|not configured/i.test(message)) return "Provider unavailable or not configured.";
  if (/timed? ?out|timeout/i.test(message)) return "Provider did not respond in time.";
  return "Could not refresh provider usage.";
}

const REF_KINDS = ["file", "fromEnv", "keychain"];
export const ENV_REF_PREFIX = "@@ai-usage-ref:";

export const CREDENTIAL_FILE_MAX_BYTES = 65536;

export const PROFILE_ENV_PY = String.raw`
import os, stat, subprocess, sys, unicodedata

def resolve_reference(kind, target, original_env, home, limit):
    if kind == "file":
        path = os.path.join(home, target[2:]) if target.startswith("~/") else target
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as fh:
            if not stat.S_ISREG(os.fstat(fh.fileno()).st_mode):
                raise ValueError()
            data = fh.read(limit + 1)
        if len(data) > limit:
            raise ValueError()
        value = data.decode("utf-8")
    elif kind == "fromEnv":
        value = original_env.get(target, "")
    elif kind == "keychain":
        value = subprocess.run(
            ["security", "find-generic-password", "-w", "-s", target],
            env=original_env, capture_output=True, timeout=10, check=True,
        ).stdout.decode("utf-8")
    else:
        raise ValueError()
    if kind != "fromEnv" and value.endswith("\n"):
        value = value[:-1]
        if value.endswith("\r"):
            value = value[:-1]
    if any(unicodedata.category(c) in ("Cc", "Cf", "Zl", "Zp") for c in value):
        raise ValueError()
    value = value.strip()
    if not value or len(value.encode("utf-8")) > limit:
        raise ValueError()
    return value

def apply_profile_env(pairs):
    original_env = dict(os.environ)
    home = os.path.expanduser("~")
    pairs = list(pairs)
    for aliases in (("MOONSHOT_API_KEY", "KIMI_API_KEY"), ("ZAI_API_KEY", "ZHIPU_API_KEY"),
                    ("COPILOT_TOKEN", "GITHUB_TOKEN", "GH_TOKEN")):
        if any(key in aliases and value.startswith("${ENV_REF_PREFIX}") for key, value in pairs):
            for key in aliases:
                os.environ.pop(key, None)
    for key, value in pairs:
        if value.startswith("${ENV_REF_PREFIX}"):
            kind, _, target = value[len("${ENV_REF_PREFIX}"):].partition(":")
            try:
                value = resolve_reference(kind, target, original_env, home, ${CREDENTIAL_FILE_MAX_BYTES})
            except Exception:
                print("Credential reference unavailable: " + key, file=sys.stderr)
                sys.exit(78)
        elif value == "~":
            value = home
        elif value.startswith("~/"):
            value = os.path.join(home, value[2:])
        os.environ[key] = value

def profile_args():
    n = int(sys.argv[1])
    apply_profile_env(zip(sys.argv[2:2+n*2:2], sys.argv[3:2+n*2:2]))
    return sys.argv[2+n*2:]
`;

export const PROFILE_EXEC_PY = PROFILE_ENV_PY + `
argv = profile_args()
binary = argv.pop()
os.execv(binary, [binary] + argv)
`;

export function encodeProfileEnv(env) {
  return Object.entries(env || {}).flatMap(([key, value]) => {
    const ref = envRef(value);
    return [key, ref ? `${ENV_REF_PREFIX}${ref.kind}:${ref.target}` : value];
  });
}

/** A `{ file }`, `{ fromEnv }` or `{ keychain }` reference, or null. */
export function envRef(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const kinds = REF_KINDS.filter((k) => typeof value[k] === "string" && value[k].trim() && !/[\x00-\x1f\x7f]/.test(value[k]));
  return kinds.length === 1 ? { kind: kinds[0], target: value[kinds[0]].trim() } : null;
}

const HOST_URL_SETTINGS = new Set(["OLLAMA_HOST", "LMSTUDIO_HOST"]);

/** True for `scheme://user[:password]@host…` (including leading whitespace or spaces in userinfo). */
export function hasUrlUserinfo(value) {
  return /^[a-z][\w+.-]*:\/\/[^/?#]*@/i.test(String(value || "").trim());
}

function validServerOrigin(value) {
  const match = /^(?:https?:\/\/)?(?:[a-z\d.-]+|\[[a-f\d:]+\])(?::(\d{1,5}))?\/?$/i.exec(String(value).trim());
  return Boolean(match && (match[1] === undefined || Number(match[1]) > 0 && Number(match[1]) <= 65535));
}

/** Returns supported settings and credential references, along with refused names. */
export function cleanProfileEnv(raw, { allowCredentials = true, provider = null } = {}) {
  const env = {};
  const refused = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { env: null, refused };
  for (const [k, v] of Object.entries(raw)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) continue;
    const ref = allowCredentials && PROFILE_CREDENTIALS.has(k) && (!provider || PROVIDER_CREDENTIALS[provider]?.includes(k)) ? envRef(v) : null;
    if (ref) {
      env[k] = { [ref.kind]: ref.target };
    } else if (
      PROFILE_SETTINGS.has(k) &&
      (typeof v === "string" || typeof v === "number") &&
      !String(v).trim().startsWith(ENV_REF_PREFIX) &&
      !hasUrlUserinfo(v) && !/[\x00-\x1f\x7f]/.test(String(v)) &&
      (!HOST_URL_SETTINGS.has(k) || validServerOrigin(v)) &&
      (!CHOICE_SETTINGS[k] || CHOICE_SETTINGS[k].has(String(v).trim().toLowerCase()))
    ) {
      env[k] = String(v);
    } else {
      refused.push(k);
    }
  }
  return { env: Object.keys(env).length ? env : null, refused };
}

/**
 * Profiles with the index of the raw entry each came from. Ids are unique per
 * provider and machine: a repeated id gets "-2", "-3"… so two "Work" profiles
 * never share a cache key or get edited together.
 */
function parseAccountEntries(rawText, { includeDisabled = false } = {}) {
  if (!rawText || !rawText.trim()) return [];
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error(`${ACCOUNTS_FILENAME} contains invalid JSON.`);
  }
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.accounts)
      ? parsed.accounts
      : [];
  const out = [];
  const taken = new Set();

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== "object") continue;
    const enabled = item.enabled !== false;
    // Disabled entries still take their id, so ids don't shift when one is toggled.

    const provider = String(item.provider || "").toLowerCase().trim();
    if (!VALID_PROVIDERS.has(provider)) continue;

    const rawDir = item.configDir ? String(item.configDir).trim() : null;
    const localServer = provider === "ollama" || provider === "lmstudio";
    const { env, refused: envRefused } = cleanProfileEnv(item.env, { provider, allowCredentials: item.machine !== "*" });
    const invalidEndpoint = localServer && Boolean(
      (rawDir && !validServerOrigin(rawDir)) || envRefused.includes(provider === "ollama" ? "OLLAMA_HOST" : "LMSTUDIO_HOST")
    );
    const invalidEnv = (item.env !== undefined && item.env !== null &&
      (typeof item.env !== "object" || Array.isArray(item.env))) || hasUrlUserinfo(rawDir);
    const configDir = invalidEndpoint || invalidEnv ? null : rawDir;
    const credentialError = envRefused.find((key) => PROFILE_CREDENTIALS.has(key)) || null;
    const label = item.label ? String(item.label).trim() : basename(configDir) || null;
    const baseId = item.id
      ? slugify(item.id, `acct-${i + 1}`)
      : slugify(label || configDir, `acct-${i + 1}`);
    const machine = item.machine === "*" ? "*" : normalizeMachine(item.machine);
    let id = baseId;
    for (let n = 2; taken.has(`${provider}\u0000${machine}\u0000${id}`); n++) id = `${baseId}-${n}`;
    taken.add(`${provider}\u0000${machine}\u0000${id}`);

    out.push({
      rawIndex: i,
      id,
      provider,
      machine,
      label,
      configDir,
      env,
      envRefused,
      credentialError,
      invalidEndpoint,
      invalidEnv,
      enabled,
    });
  }

  return includeDisabled ? out : out.filter((e) => e.enabled);
}

export function parseAccountsConfig(rawText, opts = {}) {
  return parseAccountEntries(rawText, opts).map(({ rawIndex, ...entry }) => entry);
}

/**
 * Validates optional top-level `prices` overrides in ai-usage-accounts.json.
 * Accepts `{ "model-id": [in, cacheRead, cacheWrite, out] }` or
 * `{ "model-id": { input, cacheRead, cacheWrite, output } }` (USD per 1M tokens).
 */
export function parseCustomPrices(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, val] of Object.entries(raw)) {
    const id = String(key || "").trim().toLowerCase();
    if (!id || id.length > 120) continue;
    let row = null;
    if (Array.isArray(val) && val.length >= 4) {
      row = val.slice(0, 4).map(Number);
    } else if (val && typeof val === "object" && !Array.isArray(val)) {
      const inp = Number(val.input);
      const outp = Number(val.output);
      if (Number.isFinite(inp) && Number.isFinite(outp)) {
        const cr = val.cacheRead !== undefined ? Number(val.cacheRead) : Math.round(inp * 0.1 * 1e6) / 1e6;
        const cw = val.cacheWrite !== undefined ? Number(val.cacheWrite) : Math.round(inp * 1.25 * 1e6) / 1e6;
        row = [inp, cr, cw, outp];
      }
    }
    if (row && row.every((n) => Number.isFinite(n) && n >= 0 && n <= 10000)) {
      out[id] = row;
    }
  }
  return out;
}

const VALID_WEBHOOK_FORMATS = new Set(["auto", "ntfy", "slack", "discord", "json"]);

/** Built-in webhook services, matched on whole DNS labels (`evilhooks.slack.com.example` never matches). */
export const WEBHOOK_SERVICES = [
  { id: "discord", name: "Discord", hosts: ["discord.com", "discordapp.com"] },
  { id: "slack", name: "Slack", hosts: ["hooks.slack.com"] },
  { id: "ntfy", name: "ntfy", hosts: ["ntfy.sh"] },
];

export function hostMatches(host, domain) {
  const h = String(host || "").toLowerCase().replace(/\.$/, "");
  return h === domain || h.endsWith(`.${domain}`);
}

export function webhookServiceFor(host) {
  return WEBHOOK_SERVICES.find((svc) => svc.hosts.some((d) => hostMatches(host, d))) || null;
}

/**
 * Validates the optional top-level `webhook` block in ai-usage-accounts.json:
 * `{ "url": "https://..." | { "file" | "fromEnv" | "keychain": "..." }, "format": "auto"|"ntfy"|"slack"|"discord"|"json",
 *    "allowPrivateNetwork": false }`.
 * Returns only a public summary (never the URL or the reference target): the
 * webhook helper reads the secret itself from the accounts file on this computer,
 * so it never enters shared state, the UI or a process argument list.
 */
export function parseWebhookConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const format = VALID_WEBHOOK_FORMATS.has(String(raw.format || "auto").toLowerCase())
    ? String(raw.format || "auto").toLowerCase()
    : "auto";
  const allowPrivateNetwork = raw.allowPrivateNetwork === true;
  const ref = envRef(raw.url);
  if (ref) {
    return { configured: true, source: ref.kind, service: null, format, allowPrivateNetwork };
  }
  if (typeof raw.url === "string") {
    const u = raw.url.trim();
    if (/^https:\/\/[^\s]+$/i.test(u)) {
      // No URL global in every runtime this runs in: take the host by hand.
      const m = /^https:\/\/(?:[^@\/?#]*@)?(\[[^\]\/?#]*\]|[^:\/?#]+)/i.exec(u);
      const host = m ? m[1].toLowerCase() : "";
      if (!host) return null;
      const svc = webhookServiceFor(host);
      return { configured: true, source: "url", service: svc ? svc.id : "custom", format, allowPrivateNetwork };
    }
  }
  return null;
}

export function serializeAccountsConfig(accounts, extras = {}) {
  const clean = (accounts || []).map((a) => {
    const rec = {
      id: a.id || slugify(a.label || a.configDir, "profile"),
      provider: a.provider,
    };
    if (a.label) rec.label = a.label;
    rec.machine = a.machine === null || a.machine === undefined ? "local" : a.machine;
    if (a.configDir) rec.configDir = a.configDir;
    const { env } = cleanProfileEnv(a.env, { provider: a.provider, allowCredentials: a.machine !== "*" });
    if (env) rec.env = env;
    if (a.credentialError) rec.env = { ...rec.env, [a.credentialError]: null };
    if (a.invalidEndpoint) rec.env = { ...rec.env, [a.provider === "ollama" ? "OLLAMA_HOST" : "LMSTUDIO_HOST"]: null };
    if (a.invalidEnv) rec.env = false;
    if (a.enabled === false) rec.enabled = false;
    return rec;
  });
  const doc = { accounts: clean };
  if (extras?.prices && typeof extras.prices === "object" && Object.keys(extras.prices).length > 0) {
    doc.prices = extras.prices;
  }
  if (extras?.webhook && typeof extras.webhook === "object") {
    doc.webhook = extras.webhook;
  }
  return `${JSON.stringify(doc, null, 2)}\n`;
}

export async function loadAccountsConfig(readTextFile, appHomePath) {
  if (!appHomePath) return { accounts: [], allAccounts: [], customPrices: {}, webhook: null, error: null };
  const filePath = `${appHomePath}/${ACCOUNTS_FILENAME}`;
  try {
    const text = await readTextFile(filePath);
    if (!text || !text.trim()) {
      // `empty`: the file exists but holds nothing yet (e.g. an editor mid-save).
      return { accounts: [], allAccounts: [], customPrices: {}, webhook: null, error: null, empty: true };
    }
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object") throw new SyntaxError();
    const root = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    return {
      accounts: parseAccountsConfig(text, { includeDisabled: false }),
      allAccounts: parseAccountsConfig(text, { includeDisabled: true }),
      customPrices: parseCustomPrices(root.prices),
      webhook: parseWebhookConfig(root.webhook),
      error: null,
    };
  } catch (err) {
    const invalid = err instanceof SyntaxError || /invalid JSON/.test(String(err?.message));
    const error = invalid
      ? `${ACCOUNTS_FILENAME} contains invalid JSON. Fix it and the profiles reload on their own.`
      : `Could not read ${ACCOUNTS_FILENAME}. Check the file and its permissions.`;
    return { accounts: [], allAccounts: [], customPrices: {}, webhook: null, error };
  }
}

const KNOWN_PROFILE_FIELDS = new Set(["id", "provider", "label", "machine", "configDir", "env", "enabled"]);

const profileKey = (p) => `${p.provider}\u0000${p.machine}\u0000${p.id}`;

/**
 * Applies `mutate(allAccounts)` to the accounts file as one compare-and-swap:
 * the text the list was parsed from is the `expected` snapshot, so a save from
 * another copy in between makes the write fail; then the file is read again and
 * the mutation re-applied to the fresh list (up to `attempts` times). A file that
 * doesn't parse is never overwritten.
 *
 * Whatever this version doesn't understand is kept as it was: entries it skips
 * (an unknown provider, say), unknown fields on a profile, and every top-level
 * key besides "accounts". Only `env` is rewritten, which drops plaintext
 * credentials and unsupported overrides on purpose.
 */
export async function saveAccountsConfig(readTextFile, writeTextFile, appHomePath, mutate, { attempts = 6 } = {}) {
  if (!appHomePath) throw new Error("Herdr app home path is unavailable");
  if (typeof mutate !== "function") throw new Error("saveAccountsConfig needs a mutation function");
  const filePath = `${appHomePath}/${ACCOUNTS_FILENAME}`;
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    const expected = await readTextFile(filePath);
    const nextText = applyAccountsMutation(expected, mutate);
    try {
      await writeTextFile(filePath, nextText.text, expected ?? null);
    } catch (err) {
      if ((await readTextFile(filePath)) === expected) throw err;
      lastErr = err;
      continue; // Changed underneath us: re-read and re-apply.
    }
    return {
      previousAccounts: nextText.previous,
      accounts: parseAccountsConfig(nextText.text, { includeDisabled: false }),
      allAccounts: parseAccountsConfig(nextText.text, { includeDisabled: true }),
      customPrices: parseCustomPrices(nextText.root.prices),
      webhook: parseWebhookConfig(nextText.root.webhook),
    };
  }
  throw new Error(
    `${ACCOUNTS_FILENAME} kept changing while saving (${lastErr?.message || "conflict"}). Try again.`,
  );
}

/** Pure part of saveAccountsConfig: the new file text for `mutate` applied to `text`. */
export function applyAccountsMutation(text, mutate) {
  let parsed = null;
  if (text && text.trim()) {
    try {
      parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== "object") throw new SyntaxError();
    } catch {
      throw new Error(`${ACCOUNTS_FILENAME} contains invalid JSON. Fix it before saving profiles.`);
    }
  }
  const root = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  const rawList = Array.isArray(parsed) ? parsed : Array.isArray(root.accounts) ? root.accounts : [];
  const previous = text && text.trim() ? parseAccountsConfig(text, { includeDisabled: true }) : [];

  // Pair each raw entry with the profile parsed from it.
  const extrasByKey = new Map();
  const parsedAt = new Map();
  if (text && text.trim()) {
    for (const p of parseAccountEntries(text, { includeDisabled: true })) parsedAt.set(p.rawIndex, p);
  }
  const skipped = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    const p = parsedAt.get(i);
    if (!p) {
      if (item !== null && item !== undefined) skipped.push(item);
      continue;
    }
    const extra = {};
    for (const [k, v] of Object.entries(item)) if (!KNOWN_PROFILE_FIELDS.has(k)) extra[k] = v;
    if (Object.keys(extra).length) extrasByKey.set(profileKey(p), extra);
  }

  const next = mutate([...previous]);
  const serialized = JSON.parse(serializeAccountsConfig(next));
  const accounts = serialized.accounts.map((rec, i) => {
    // serializeAccountsConfig maps 1:1, so next[i] is this record in parsed form.
    const extra = next[i] ? extrasByKey.get(profileKey({ ...next[i], id: rec.id })) : null;
    return extra ? { ...extra, ...rec } : rec;
  });
  const doc = { ...root, accounts: [...accounts, ...skipped] };
  return { text: `${JSON.stringify(doc, null, 2)}\n`, previous, root };
}

/**
 * Resolves all AccountEntry targets for a given provider across a list of target machines.
 */
export function resolveProviderEntries(providerId, targetMachines, customAccounts = []) {
  const machinesList =
    Array.isArray(targetMachines) && targetMachines.length > 0 ? targetMachines : [null];
  const entries = [];
  const seen = new Set();

  for (const machine of machinesList) {
    const matching = new Map();
    const applicable = (customAccounts || []).filter((entry) => entry.provider === providerId);
    for (const scope of ["*", machine]) {
      for (const entry of applicable) {
        if (entry.machine === scope) matching.set(entry.id, entry);
      }
    }
    if (!matching.has("default")) matching.set("default", { id: "default" });
    const defaultOverride = matching.get("default");
    matching.delete("default");

    let profileNumber = 0;
    for (const profile of [defaultOverride, ...matching.values()]) {
      if (profile.enabled === false) continue;
      const key = accountCacheKey(machine, providerId, profile.id);
      if (seen.has(key)) continue;
      seen.add(key);
      const isDefault = profile.id === "default";
      entries.push({
        key,
        id: profile.id,
        providerId,
        machine,
        label: profile.label || (isDefault ? null : profile.id),
        configDir: profile.configDir || null,
        env: profile.env || null,
        credentialError: profile.credentialError,
        invalidEndpoint: profile.invalidEndpoint,
        invalidEnv: profile.invalidEnv,
        alias: isDefault ? null : `Profile ${++profileNumber}`,
        isDefault,
      });
    }
  }

  return entries;
}

export function formatEntryTitle(entry, snap, multiMachine) {
  const host = machineName(entry.machine);
  const parts = [];
  if (!identitiesShown() && !entry.isDefault && (entry.alias || entry.label)) {
    parts.push(entry.alias || "Profile");
  } else if (identitiesShown() && entry.label) {
    parts.push(entry.label);
  } else if (accountIdentity(snap?.account)) {
    parts.push(accountIdentity(snap.account));
  } else if (identitiesShown() && snap?.account?.label) {
    parts.push(snap.account.label);
  } else if (multiMachine) {
    parts.push(host);
  } else {
    parts.push("Default");
  }
  if (multiMachine && !parts.includes(host)) {
    parts.push(host);
  }
  return parts.join(" · ");
}

/**
 * Builds an argv array suitable for Herdr's `tab.new` / `terminal.open` that launches
 * the provider's CLI with the selected account's profile env already exported.
 */
export function buildLaunchArgv(provider, entry) {
  if (!provider?.launchCmd || !Array.isArray(provider.launchCmd) || provider.launchCmd.length === 0) {
    return null;
  }
  if (profileCredentialError(entry)) return ["/bin/sh", "-c", "printf '%s\\n' \"$1\" >&2; exit 78", "--", profileCredentialError(entry)];
  const env = { ...(entry?.env || {}) };
  if (entry?.configDir) {
    if (provider.id === "claude" && !env.CLAUDE_CONFIG_DIR) {
      env.CLAUDE_CONFIG_DIR = entry.configDir;
    } else if (provider.id === "codex" && !env.CODEX_HOME) {
      env.CODEX_HOME = entry.configDir;
    } else if (provider.id === "copilot" && !env.COPILOT_CONFIG_DIR) {
      env.COPILOT_CONFIG_DIR = entry.configDir;
    } else if (provider.id === "cursor" && !env.CURSOR_CONFIG_DIR) {
      env.CURSOR_CONFIG_DIR = entry.configDir;
    } else if (provider.id === "opencode" && !env.OPENCODE_CONFIG_DIR) {
      env.OPENCODE_CONFIG_DIR = entry.configDir;
    } else if (provider.id === "ollama" && !env.OLLAMA_HOST && /^https?:\/\//i.test(entry.configDir)) {
      env.OLLAMA_HOST = entry.configDir;
    } else if (provider.id === "lmstudio" && !env.LMSTUDIO_HOST && /^https?:\/\//i.test(entry.configDir)) {
      env.LMSTUDIO_HOST = entry.configDir;
    } else if ((provider.id === "antigravity" || provider.id === "grok") && !env.HOME) {
      env.HOME = entry.configDir;
    }
  }

  const cleaned = cleanProfileEnv(env, { provider: provider.id });
  const refused = cleaned.refused.find((name) => PROFILE_CREDENTIALS.has(name));
  if (refused) return ["/bin/sh", "-c", "printf '%s\\n' \"$1\" >&2; exit 78", "--", `Credential reference unavailable: ${refused}`];
  const args = encodeProfileEnv(cleaned.env);
  if (!args.length) return [...provider.launchCmd];

  const [binary, ...rest] = provider.launchCmd;
  return ["/bin/sh", "-lc",
    'bin=$(command -v "$1") || for dir in "$HOME/.local/bin" /opt/homebrew/bin /usr/local/bin; do ' +
    'if [ -x "$dir/$1" ]; then bin="$dir/$1"; break; fi; done; shift; ' +
    'py=$(command -v python3) || py=/usr/bin/python3; ' +
    'script="$1"; shift; count="$1"; shift; ' +
    'case "$bin" in /*) ;; *) exit 127 ;; esac; ' +
    'exec "$py" -I -c "$script" "$count" "$@" "$bin"',
    "--", binary,
    PROFILE_EXEC_PY, String(args.length / 2), ...args, ...rest];
}
