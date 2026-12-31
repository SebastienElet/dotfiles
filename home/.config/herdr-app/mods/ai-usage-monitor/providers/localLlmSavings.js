import { parseJsonPayload, runPython, helperExitError } from "./runtime.js";
import { SCAN_PY } from "./localTokens.js";

// Reference cloud API pricing (USD per 1M tokens) used to calculate how much
// running local LLMs (Ollama, LM Studio, or local models via coding agents)
// saved compared to equivalent cloud API usage. Each tier is the current model of
// that line at standard list prices (checked 2026-12-03); ids stay stable for saved prefs.
export const CLOUD_BENCHMARKS = [
  { id: "opus", label: "Claude Opus 5.5", shortLabel: "Opus", inPerM: 4.0, outPerM: 20.0 },
  { id: "sonnet", label: "Claude Sonnet 5.5", shortLabel: "Sonnet", inPerM: 2.0, outPerM: 10.0 },
  { id: "gpt5", label: "GPT-6.2 Sol / Codex", shortLabel: "GPT", inPerM: 2.0, outPerM: 10.0 },
  { id: "gemini", label: "Gemini 4 Neon", shortLabel: "Gemini", inPerM: 3.0, outPerM: 15.0 },
  { id: "mini", label: "Haiku 5.5 / GPT-6 Luna", shortLabel: "Mini", inPerM: 0.1, outPerM: 0.5 },
];

// Baselines you can price local tokens against. "auto" picks a cloud tier per
// model; "openrouter" prices each local model against the closest OpenRouter
// route (falling back to auto when OpenRouter doesn't carry that model).
export const LOCAL_BASELINE_OPTIONS = [
  { id: "auto", label: "Auto" },
  { id: "sonnet", label: "Sonnet" },
  { id: "opus", label: "Opus" },
  { id: "gpt5", label: "GPT" },
  { id: "gemini", label: "Gemini" },
  { id: "openrouter", label: "OpenRouter" },
];

export const OPENROUTER_BASELINE = "openrouter";

const BENCHMARK_MAP = Object.fromEntries(CLOUD_BENCHMARKS.map((b) => [b.id, b]));

export function autoMatchCloudBenchmark(modelName) {
  const m = String(modelName || "").toLowerCase();
  // Frontier / large reasoning local models -> Claude Opus tier
  if (
    /deepseek-r1|qwq|reasoning|thinking|\b(70b|72b|120b|123b|235b|405b|671b)\b/.test(m)
  ) {
    return BENCHMARK_MAP.opus;
  }
  // Mid-large coding / flagship open models -> Claude Sonnet tier
  if (
    /coder|codestral|devstral|qwen3|gpt-oss|deepseek|\b(27b|30b|32b|34b)\b/.test(m)
  ) {
    return BENCHMARK_MAP.sonnet;
  }
  // Compact and 7B-9B models (Gemma, Phi, ...) -> Mini tier
  if (
    /\b(0\.5b|1b|1\.5b|2b|3b|4b|7b|8b|9b)\b|tiny|nano|smollm|gemma|phi/.test(m)
  ) {
    return BENCHMARK_MAP.mini;
  }
  // General mid-size (12B-24B Llama/Mistral/Qwen) -> GPT / Codex tier
  return BENCHMARK_MAP.gpt5;
}

export function resolveCloudBenchmark(modelName, baselinePref = "auto") {
  if (baselinePref && baselinePref !== "auto" && BENCHMARK_MAP[baselinePref]) {
    return BENCHMARK_MAP[baselinePref];
  }
  return autoMatchCloudBenchmark(modelName);
}

export function computeBenchmarkCostUsd(inputTokens, outputTokens, benchmark) {
  if (!benchmark) return 0;
  const inp = Math.max(0, Number(inputTokens) || 0);
  const out = Math.max(0, Number(outputTokens) || 0);
  return (inp * benchmark.inPerM + out * benchmark.outPerM) / 1_000_000;
}

// Parses on-device numeric token counters for local LLMs (never reads prompt text):
// 1. LM Studio conversations (*.conversation.json stats blocks)
// 2. LM Studio server logs (server-logs/**/*.log prompt_tokens/completion_tokens)
// 3. Ollama server logs (~/.ollama/logs/server*.log prompt_eval_count / llama.cpp eval counts)
// 4. Local/open-weight models routed through Claude Code, Codex, or OpenCode logs
export const LOCAL_LLM_SCRIPT = `
import datetime, json, os, re, time
${SCAN_PY}

now_ts = time.time()
local_now = datetime.datetime.now()
today_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
week_start = now_ts - 7 * 86400
month_start = local_now.replace(day=1, hour=0, minute=0, second=0, microsecond=0).timestamp()
earliest_cutoff = min(week_start, month_start)

home = os.path.expanduser("~")

def parse_ts(val, fallback=0.0):
    # Seconds since the epoch, or fallback for anything that isn't a usable time.
    if not val or isinstance(val, bool):
        return fallback
    if isinstance(val, (int, float)):
        v = float(val)
        v = v / 1000.0 if v > 1e12 else v
        return v if 0 < v < 4102444800 else fallback
    try:
        s = str(val)[:64].strip()
        if re.fullmatch(r"\\d+(?:\\.\\d+)?", s):
            v = float(s)
            v = v / 1000.0 if v > 1e12 else v
            return v if 0 < v < 4102444800 else fallback
        s = re.sub(r"[zZ]$", "+00:00", s)
        s = re.sub(r"([+-]\\d{2})(\\d{2})$", r"\\1:\\2", s)
        # Python 3.9's fromisoformat takes only 3 or 6 fractional digits.
        s = re.sub(r"\\.(\\d+)", lambda m: "." + (m.group(1) + "000000")[:6], s, count=1)
        v = datetime.datetime.fromisoformat(s).timestamp()
        return v if 0 < v < 4102444800 else fallback
    except Exception:
        return fallback

def clean_model(name):
    s = str(name or "local-model").strip()
    for prefix in ("ollama/", "lmstudio/", "local/", "openai/"):
        if s.lower().startswith(prefix):
            s = s[len(prefix):]
    if s.startswith(("/", "~/", "\\\\")) or re.match(r"^[A-Za-z]:[\\\\/]", s):
        s = re.split(r"[\\\\/]", s.rstrip("/\\\\"))[-1]
    elif "/" in s and len(s) > 28:
        s = s.split("/")[-1]
    if len(s) > 30:
        s = s[:29] + "…"
    return s or "local-model"

LOCAL_MODEL_RE = re.compile(
    r"(^|/)(ollama|lmstudio|local|llamacpp|vllm)/|"
    r":(latest|\\d+(\\.\\d+)?b)\\b|"
    r"(gguf|mlx|q4_k|q5_k|q6_k|q8_0|fp16|awq|exl2)|"
    r"\\b(qwen|llama|deepseek-r1|qwq|gemma|mistral|mixtral|codestral|devstral|phi-?3|phi-?4|gpt-oss|starcoder|nemotron|granite|smollm|yi-)\\b",
    re.I,
)

def is_local_model(name):
    if not name:
        return False
    s = str(name).strip().lower()
    if s.startswith("<"):
        return False
    if any(cloud in s for cloud in ("claude-", "gpt-4", "gpt-5", "o1-", "o3-", "gemini-", "grok-")):
        return bool(re.search(r"^(ollama|lmstudio|local)/", s))
    return bool(LOCAL_MODEL_RE.search(s))

def new_bucket():
    return {"input": 0, "output": 0, "tokens": 0, "turns": 0}

def add_bucket(b, inp, out):
    b["input"] += inp
    b["output"] += out
    b["tokens"] += inp + out
    b["turns"] += 1

models_map = {}

def record_local(runtime, ts, model_raw, inp, out):
    inp = num(inp)
    out = num(out)
    if inp + out <= 0 or ts < earliest_cutoff:
        return
    m = clean_model(model_raw)
    key = f"{runtime}::{m.lower()}"
    rec = models_map.get(key)
    if rec is None:
        rec = {
            "model": m,
            "rawModel": str(model_raw or m)[:120],
            "runtime": runtime,
            "today": new_bucket(),
            "week": new_bucket(),
            "month": new_bucket(),
        }
        models_map[key] = rec
    if ts >= month_start:
        add_bucket(rec["month"], inp, out)
    if ts >= week_start:
        add_bucket(rec["week"], inp, out)
    if ts >= today_start:
        add_bucket(rec["today"], inp, out)


# Every log is found with find_files (regular files under its root, no symlinks
# followed) and read with scan_lines/scan_json (a bad record is skipped, and an
# unchanged log isn't parsed again). A record is [key, ts, runtime, model, input, output].
SCAN_SECONDS = 5.0  # well under the 15 s helper timeout
state = ScanState("local-llm-v1.json")
discovery_state = state
collected = []

def fresh(st):
    return st.st_mtime >= earliest_cutoff - 3600

def rec(key, ts, runtime, model, inp, out):
    if ts < earliest_cutoff or inp + out <= 0:
        return []
    # Kept close to raw so OpenRouter matching sees the whole name; record_local
    # does the display cleaning.
    name = re.sub("[^A-Za-z0-9._:/@+-]", " ", str(model or "")).strip()[:120]
    return [[key, ts, runtime, name, inp, out]]

def lines_of(src, path, st, handler, ctx0, needles=None, as_json=True):
    collected.extend(scan_lines(state, src + "|" + path, path, st, handler, ctx0, needles, as_json, cutoff=earliest_cutoff))

def json_of(src, path, st, handler):
    collected.extend(scan_json(state, src + "|" + path, path, st, handler, cutoff=earliest_cutoff))

# 1. LM Studio directories (honoring ~/.lmstudio-home-pointer)
lms_dirs = []
pointer = open_regular(os.path.join(home, ".lmstudio-home-pointer"))
if pointer is not None:
    try:
        with pointer:
            p = pointer.read(4096).decode("utf-8", "ignore").strip()
        if p and os.path.isabs(p) and os.path.isdir(p):
            lms_dirs.append(p)
    except Exception:
        pass
for cand in (os.path.join(home, ".lmstudio"), os.path.join(home, ".cache", "lm-studio")):
    if os.path.isdir(cand) and cand not in lms_dirs:
        lms_dirs.append(cand)

MODEL_ID_RE = re.compile(r"[\\w.:/@-]{2,80}")

def model_id(v):
    # Only something shaped like a model id counts: free text that happens to
    # sit in a "model" field (or a log line) is never kept as a model name.
    s = text(v)
    return s if s and MODEL_ID_RE.fullmatch(s) else ""

def walk_lms_stats(node, default_model, default_ts, out_list, depth=0):
    if depth > 40 or len(out_list) > 100000:
        return
    if isinstance(node, list):
        for item in node:
            walk_lms_stats(item, default_model, default_ts, out_list, depth + 1)
        return
    if not isinstance(node, dict):
        return
    m = (
        model_id(node.get("indexedModelIdentifier"))
        or model_id(node.get("modelIdentifier"))
        or model_id(node.get("identifier"))
        or model_id(node.get("model"))
        or default_model
    )
    ts = parse_ts(node.get("createdAt") or node.get("timestamp") or node.get("lastUsedTime"), default_ts)
    stats = node.get("stats") if isinstance(node.get("stats"), dict) else None
    src = stats if stats else node
    p_tok = src.get("promptTokensCount")
    if p_tok is None:
        p_tok = src.get("prompt_tokens")
    c_tok = src.get("predictedTokensCount")
    if c_tok is None:
        c_tok = src.get("completion_tokens")
    if isinstance(p_tok, (int, float)) or isinstance(c_tok, (int, float)):
        inp = num(p_tok)
        out = num(c_tok)
        if inp + out > 0:
            out_list.extend(rec(None, ts, "lmstudio", m, inp, out))
            return
    for k, v in node.items():
        if k in ("content", "text", "prompt", "systemPrompt", "attachments"):
            continue
        if isinstance(v, (dict, list)):
            walk_lms_stats(v, m, ts, out_list, depth + 1)

def h_lms_conversation(data, mtime):
    found = []
    base_ts = parse_ts(data.get("lastUsedTime") or data.get("createdAt"), mtime) if isinstance(data, dict) else mtime
    base_model = "lmstudio-model"
    if isinstance(data, dict):
        lc = obj(data.get("lastUsedModel"))
        base_model = model_id(lc.get("identifier")) or model_id(lc.get("indexedModelIdentifier")) or base_model
    walk_lms_stats(data, base_model, base_ts, found)
    return found

ts_re = re.compile(r"\\[(\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}:\\d{2}:\\d{2})")
pt_re = re.compile(r'"prompt_tokens"\\s*:\\s*(\\d+)')
ct_re = re.compile(r'"completion_tokens"\\s*:\\s*(\\d+)')
mod_re = re.compile(r'"model"\\s*:\\s*"([\\w.:/@-]{2,80})"')

def h_lms_log(line, ctx):
    tm = ts_re.search(line)
    if tm:
        ctx["ts"] = parse_ts(tm.group(1), ctx["ts"])
    mm = mod_re.search(line)
    if mm:
        ctx["model"] = mm.group(1)
    if "prompt_tokens" in line or "completion_tokens" in line:
        pm = pt_re.search(line)
        cm = ct_re.search(line)
        if pm or cm:
            return rec(None, ctx["ts"], "lmstudio", ctx["model"], num(pm.group(1)) if pm else 0, num(cm.group(1)) if cm else 0)
    return []

for ldir in lms_dirs:
    # 1a. LM Studio conversations/*.conversation.json
    for path, st in find_files(os.path.join(ldir, "conversations"), "**/*.json"):
        if fresh(st):
            json_of("lms", path, st, lambda data, m=st.st_mtime: h_lms_conversation(data, m))
    # 1b. LM Studio server-logs/**/*.log
    for path, st in find_files(os.path.join(ldir, "server-logs"), "**/*.log"):
        if fresh(st):
            lines_of("lmslog", path, st, h_lms_log, {"ts": st.st_mtime, "model": "lmstudio-model"}, as_json=False)

# 2. Ollama server logs (~/.ollama/logs/server*.log)
ollama_log_dirs = [os.path.join(home, ".ollama", "logs")]
if os.environ.get("OLLAMA_LOGS"):
    ollama_log_dirs.insert(0, os.environ["OLLAMA_LOGS"])

iso_re = re.compile(r"(\\d{4}[/-]\\d{2}[/-]\\d{2}[ T]\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:[zZ]|[+-]\\d{2}:?\\d{2})?)")
ol_mod_re = re.compile(r'(?:model=|loaded model |"model"\\s*:\\s*")([a-zA-Z0-9._:/-]{2,80})')
ol_pe_re = re.compile(r'"?prompt_eval_count"?\\s*[:=]\\s*(\\d+)')
ol_ev_re = re.compile(r'(?<![A-Za-z_])"?eval_count"?\\s*[:=]\\s*(\\d+)')
llama_prompt_re = re.compile(r"prompt eval time\\s*=\\s*[\\d.]+\\s*ms\\s*/\\s*(\\d+)\\s*tokens", re.I)
llama_eval_re = re.compile(r"(?<!prompt )eval time\\s*=\\s*[\\d.]+\\s*ms\\s*/\\s*(\\d+)\\s*tokens", re.I)

def h_ollama_log(line, ctx):
    tm = iso_re.search(line)
    if tm:
        ctx["ts"] = parse_ts(tm.group(1).replace("/", "-"), ctx["ts"])
    mm = ol_mod_re.search(line)
    if mm:
        cand = mm.group(1).strip('"')
        if not cand.startswith("/"):
            ctx["model"] = cand
    pe = ol_pe_re.search(line)
    ev = ol_ev_re.search(line)
    if pe or ev:
        return rec(None, ctx["ts"], "ollama", ctx["model"], num(pe.group(1)) if pe else 0, num(ev.group(1)) if ev else 0)
    lp = llama_prompt_re.search(line)
    if lp:
        ctx["pending"] = num(lp.group(1))
        return []
    le = llama_eval_re.search(line)
    if le:
        pending = ctx["pending"]
        ctx["pending"] = 0
        return rec(None, ctx["ts"], "ollama", ctx["model"], pending, num(le.group(1)))
    return []

for odir in ollama_log_dirs:
    for path, st in find_files(odir, "server*.log"):
        if fresh(st):
            lines_of("ollama", path, st, h_ollama_log, {"ts": st.st_mtime, "model": "ollama-model", "pending": 0}, as_json=False)

def runtime_of(*names):
    return "lmstudio" if any("lmstudio" in n.lower() for n in names) else "ollama"

# 3. Local models used through Claude Code / Codex / OpenCode logs
def h_claude_local(d, path):
    msg = obj(d.get("message"))
    model = text(msg.get("model"))
    if not is_local_model(model):
        return []
    usage = msg.get("usage")
    if not isinstance(usage, dict):
        return []
    ts = parse_ts(d.get("timestamp"))
    mid = text(msg.get("id")) or text(d.get("uuid")) or "%s:%s" % (path, ts)
    inp = num(usage.get("input_tokens")) + num(usage.get("cache_read_input_tokens")) + num(usage.get("cache_creation_input_tokens"))
    out = num(usage.get("output_tokens"))
    if ts < earliest_cutoff:
        return []
    # kept even at zero tokens: the last copy of a message id wins, as Claude Code rewrites it
    return [[mid, ts, runtime_of(model), clean_model(model), inp, out]]

claude_dir = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(home, ".claude")
claude_local_seen = {}
for path, st in find_files(claude_dir, "projects/*/*.jsonl"):
    if fresh(st):
        for r in scan_lines(state, "claude|" + path, path, st, lambda d, ctx, p=path: h_claude_local(d, p), {},
                            [b'"usage"'], cutoff=earliest_cutoff):
            claude_local_seen[r[0]] = r
collected.extend(claude_local_seen.values())

def h_codex_local(d, ctx):
    payload = d.get("payload")
    if not isinstance(payload, dict):
        return []
    if d.get("type") == "turn_context" and payload.get("model"):
        ctx["model"] = text(payload.get("model"))
    elif payload.get("type") == "token_count" and is_local_model(ctx["model"]):
        info = payload.get("info")
        if not isinstance(info, dict):
            return []
        tot = num(obj(info.get("total_token_usage")).get("total_tokens"))
        if tot <= 0 or tot == ctx["last"]:
            return []
        ctx["last"] = tot
        lu = obj(info.get("last_token_usage"))
        model = ctx["model"]
        return rec(None, parse_ts(d.get("timestamp")), runtime_of(model), model, num(lu.get("input_tokens")), num(lu.get("output_tokens")))
    return []

codex_dir = os.environ.get("CODEX_HOME") or os.path.join(home, ".codex")
for path, st in find_files(codex_dir, "sessions/*/*/*/*.jsonl"):
    if fresh(st):
        lines_of("codex", path, st, h_codex_local, {"model": "", "last": -1}, [b"token_count", b"turn_context"])

def h_opencode_local(d, mtime):
    if not isinstance(d, dict):
        return []
    prov = (text(d.get("providerID")) or text(d.get("provider"))).lower()
    model = text(d.get("modelID")) or text(d.get("model"))
    if prov not in ("ollama", "lmstudio", "local", "llamacpp", "vllm") and not is_local_model(model):
        return []
    tok = d.get("tokens")
    if not isinstance(tok, dict):
        return []
    inp = num(tok.get("input"))
    out = num(tok.get("output")) + num(tok.get("reasoning"))
    ts = parse_ts(obj(d.get("time")).get("created") or d.get("createdAt"), mtime)
    return rec(None, ts, runtime_of(prov, model), model or prov, inp, out)

for path, st in find_files(os.path.join(home, ".local", "share", "opencode", "storage", "message"), "**/*.json"):
    if fresh(st):
        json_of("opencode", path, st, lambda d, m=st.st_mtime: h_opencode_local(d, m))

state.save()

def _valid_llm_rec(r):
    if not isinstance(r, list) or len(r) != 6:
        return False
    return (
        isinstance(r[1], (int, float)) and not isinstance(r[1], bool)
        and isinstance(r[2], str) and isinstance(r[3], str)
        and isinstance(r[4], int) and not isinstance(r[4], bool)
        and isinstance(r[5], int) and not isinstance(r[5], bool)
    )

if scan_incomplete[0]:
    for key, entry in state.old.items():
        if key not in state.new and isinstance(entry, dict):
            src = entry.get("source")
            for r in _keep(entry.get("recs") or [], earliest_cutoff):
                if not _valid_llm_rec(r):
                    continue
                if src == "claude":
                    if r[0] not in claude_local_seen:
                        claude_local_seen[r[0]] = r
                        collected.append(r)
                else:
                    collected.append(r)

for r in collected:
    if _valid_llm_rec(r):
        _k, ts, rt, model, inp, out = r
        record_local(rt, ts, model, inp, out)

models_list = sorted(models_map.values(), key=lambda x: x["week"]["tokens"], reverse=True)
print(json.dumps({
    "ok": True,
    "models": models_list,
    "partial": scan_partial[0],
    "partialReasons": sorted(partial_reasons),
}))
`;

/** Scans local token counters on one machine. */
export async function fetchLocalLlmUsage({ exec, machine }) {
  const res = await runPython(exec, machine, LOCAL_LLM_SCRIPT, [], 15000);
  if (res.code !== 0) {
    throw helperExitError(res, "Local LLM");
  }
  const payload = parseJsonPayload(res.stdout, "local llm usage");
  return {
    machine: machine || null,
    fetchedAt: Date.now(),
    models: Array.isArray(payload.models) ? payload.models : [],
    partial: payload.partial === true,
    partialReasons: Array.isArray(payload.partialReasons) ? payload.partialReasons : [],
  };
}

// Suffixes local runtimes and quantizers add that OpenRouter route IDs omit.
const OR_QUANT_RE =
  /(?:^|[-_.:/\s])(?:i?q[2-8](?:_[a-z0-9]+)*|fp(?:4|8|16|32)|bf16|f16|f32|[2-8]bit|awq|gptq|gguf|mlx|exl[23])(?=$|[-_.:/\s])/gi;
const OR_NOISE = new Set([
  "instruct",
  "chat",
  "it",
  "latest",
  "preview",
  "base",
  "draft",
  "gguf",
  "mlx",
  "awq",
  "gptq",
  "fp16",
  "bf16",
  "fp8",
  "f16",
  "f32",
]);
const OR_RUNTIME_PREFIX_RE =
  /^(?:ollama|lmstudio|local|openai|llamacpp|vllm|hf|huggingface|lmstudio-community|mlx-community|bartowski|unsloth|ggml-org|thebloke)\//i;

function normalizeModelForOr(name) {
  let s = String(name || "").trim();
  if (!s) return "";
  // Full file paths (e.g. LM Studio GGUF paths) -> keep the filename.
  if (s.startsWith("/") || s.startsWith("~/") || s.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(s) || /\.(?:gguf|bin|safetensors)$/i.test(s)) {
    const parts = s.replace(/[\\/]+$/, "").split(/[\\/]/);
    s = parts[parts.length - 1] || s;
  }
  s = s.replace(/\.(?:gguf|bin|safetensors)$/i, "");
  // Strip runtime / quantizer org prefixes while preserving the model slug.
  while (OR_RUNTIME_PREFIX_RE.test(s)) {
    s = s.replace(OR_RUNTIME_PREFIX_RE, "");
  }
  // If still vendor/model, drop the vendor prefix so local "qwen2.5-coder:32b"
  // compares cleanly against OpenRouter's "qwen/qwen-2.5-coder-32b-instruct".
  if (s.includes("/")) {
    s = s.slice(s.lastIndexOf("/") + 1);
  }
  return s.trim();
}

function tokenizeForOr(raw) {
  const cleaned = normalizeModelForOr(raw)
    .toLowerCase()
    .replace(OR_QUANT_RE, " ")
    // Split letter->digit boundaries so "qwen2.5", "phi4", "llama3.1", "gemma3"
    // match "qwen-2.5", "phi-4", "llama-3.1", "gemma-3". Keep "a3b" / "32b" intact.
    .replace(/([a-z])(\d)/g, (m, a, d, offset, str) => {
      // Keep active-param MoE tags like "a3b" together.
      if (a === "a" && /^\d+(?:\.\d+)?b(?:\b|[^a-z0-9])/i.test(str.slice(offset + 1))) return m;
      return `${a} ${d}`;
    });
  const all = cleaned
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const kept = all.filter((t) => !OR_NOISE.has(t));
  const tokens = kept.length > 0 ? kept : all;
  const sizes = new Set();
  for (const t of tokens) {
    // Capture total parameter sizes like "32b", "70b", "7b", "14b" (not MoE "a3b").
    if (/^\d+b$/.test(t)) sizes.add(t);
  }
  return {
    tokens: new Set(tokens),
    compact: tokens.join("").slice(0, 64),
    sizes,
  };
}

function diceSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigrams = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) || 0) + 1);
  }
  let inter = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const n = bigrams.get(bg) || 0;
    if (n > 0) {
      inter++;
      bigrams.set(bg, n - 1);
    }
  }
  return (2 * inter) / (a.length - 1 + (b.length - 1));
}

function buildOpenRouterIndex(openRouterPrices) {
  if (!openRouterPrices || typeof openRouterPrices !== "object") return [];
  const entries = [];
  for (const [mid, rates] of Object.entries(openRouterPrices)) {
    if (typeof mid !== "string" || !mid || !Array.isArray(rates) || rates.length < 3) continue;
    const inPerM = Number(rates[0]);
    const outPerM = Number(rates[2]);
    if (!(inPerM > 0) || !(outPerM > 0)) continue;
    const base = mid.split("/").slice(-1)[0].split(":")[0];
    const parsed = tokenizeForOr(base);
    if (parsed.tokens.size === 0 || parsed.compact.length < 4) continue;
    entries.push({ mid, inPerM, outPerM, ...parsed, isPlain: !mid.includes(":") });
  }
  return entries;
}

/**
 * Matches a local model name to the closest OpenRouter route in `openRouterPrices`,
 * ignoring quantization/runtime suffixes and respecting parameter sizes.
 */
export function matchOpenRouterModel(modelName, openRouterPrices, prebuiltIndex = null) {
  const index = prebuiltIndex || buildOpenRouterIndex(openRouterPrices);
  if (index.length === 0) return null;
  const want = tokenizeForOr(modelName);
  if (want.tokens.size === 0 || want.compact.length < 4) return null;

  let best = null;
  let bestScore = 0;
  for (const entry of index) {
    let inter = 0;
    for (const t of want.tokens) {
      if (entry.tokens.has(t)) inter++;
    }
    const union = want.tokens.size + entry.tokens.size - inter;
    const jaccard = union > 0 ? inter / union : 0;
    let sim = diceSimilarity(want.compact, entry.compact);

    // Parameter-size alignment: avoid matching a 32B distill to a 671B flagship
    // or a 7B model to a 70B model.
    let sizeAdj = 0;
    if (want.sizes.size > 0 && entry.sizes.size > 0) {
      let sameSize = false;
      for (const sz of want.sizes) {
        if (entry.sizes.has(sz)) sameSize = true;
      }
      sizeAdj = sameSize ? 0.12 : -0.35;
    } else if (want.sizes.size > 0 && entry.sizes.size === 0) {
      // Local model specifies a size (e.g. deepseek-r1:32b or phi4:14b), route has none.
      // Modest penalty so a sized distill route wins when present, while unsized
      // single-size models like microsoft/phi-4 can still match.
      sizeAdj = -0.12;
    }

    let bonus = 0;
    if (
      sizeAdj >= 0 &&
      want.compact.length >= 4 &&
      entry.compact.length >= 4 &&
      (want.compact.includes(entry.compact) || entry.compact.includes(want.compact))
    ) {
      sim = Math.max(sim, 0.9);
      bonus = 0.12;
    }

    let score = 0.5 * jaccard + 0.5 * sim + bonus + sizeAdj;
    if (entry.isPlain) score += 0.02;
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }
  if (!best || bestScore < 0.55) return null;
  return { id: best.mid, inPerM: best.inPerM, outPerM: best.outPerM };
}

/** Validates a pre-matched OpenRouter object (e.g. from fixtures), or null. */
function openRouterMatch(m) {
  const or = m?.openRouter;
  if (!or || typeof or.id !== "string" || !or.id) return null;
  const inPerM = Number(or.inPerM);
  const outPerM = Number(or.outPerM);
  if (!(inPerM > 0) || !(outPerM > 0)) return null;
  return { id: or.id, inPerM, outPerM };
}

/** Cost of tokens at per-million rates. */
export function computeRatesCostUsd(inputTokens, outputTokens, inPerM, outPerM) {
  const inp = Math.max(0, Number(inputTokens) || 0);
  const out = Math.max(0, Number(outputTokens) || 0);
  return (inp * inPerM + out * outPerM) / 1_000_000;
}

/**
 * What one local model is priced against: its matched OpenRouter route when that
 * baseline is selected, otherwise the closest cloud tier.
 */
function benchmarkForModel(m, baseline) {
  if (baseline === OPENROUTER_BASELINE && m.openRouter) {
    return {
      id: OPENROUTER_BASELINE,
      label: `OpenRouter ${m.openRouter.id}`,
      shortLabel: "OpenRouter",
      fullLabel: `OpenRouter ${m.openRouter.id}`,
      inPerM: m.openRouter.inPerM,
      outPerM: m.openRouter.outPerM,
    };
  }
  return resolveCloudBenchmark(m.model, baseline);
}

/**
 * Aggregates raw local LLM token counters across one or more machines and
 * computes both per-model cloud savings (against auto-matched or user-chosen
 * cloud baseline) and a 4-way cloud model comparison matrix (Opus, Sonnet,
 * GPT, Gemini).
 */
export function summarizeLocalLlmSavings(
  rawList,
  { baseline = "auto", runtimeFilter = null, openRouterPrices = null } = {},
) {
  const scans = rawList || [];
  const partial = scans.some((entry) => entry?.partial === true);
  const orIndex = buildOpenRouterIndex(openRouterPrices);
  const catalogAvailable = orIndex.length > 0 || scans.some((entry) => entry?.openRouterAvailable === true);
  const merged = new Map();
  for (const data of scans) {
    if (!data || !Array.isArray(data.models)) continue;
    for (const m of data.models) {
      if (!m?.model) continue;
      if (runtimeFilter && m.runtime !== runtimeFilter) continue;
      const key = `${m.runtime || "local"}::${m.model.toLowerCase()}`;
      const matchedOr =
        orIndex.length > 0
          ? matchOpenRouterModel(m.rawModel || m.model, null, orIndex)
          : openRouterMatch(m);
      const prev = merged.get(key) || {
        model: m.model,
        runtime: m.runtime || "local",
        openRouter: matchedOr,
        today: { input: 0, output: 0, tokens: 0, turns: 0 },
        week: { input: 0, output: 0, tokens: 0, turns: 0 },
        month: { input: 0, output: 0, tokens: 0, turns: 0 },
      };
      if (!prev.openRouter && matchedOr) prev.openRouter = matchedOr;
      for (const win of ["today", "week", "month"]) {
        const s = m[win];
        if (!s) continue;
        prev[win].input += s.input || 0;
        prev[win].output += s.output || 0;
        prev[win].tokens += s.tokens || 0;
        prev[win].turns += s.turns || 0;
      }
      merged.set(key, prev);
    }
  }

  if (merged.size === 0 && !partial) return null;

  const totals = {
    today: { input: 0, output: 0, tokens: 0, turns: 0, savedUsd: 0 },
    week: { input: 0, output: 0, tokens: 0, turns: 0, savedUsd: 0 },
    month: { input: 0, output: 0, tokens: 0, turns: 0, savedUsd: 0 },
  };

  const models = [];
  for (const m of merged.values()) {
    const bench = benchmarkForModel(m, baseline);
    const todaySaved = computeBenchmarkCostUsd(m.today.input, m.today.output, bench);
    const weekSaved = computeBenchmarkCostUsd(m.week.input, m.week.output, bench);
    const monthSaved = computeBenchmarkCostUsd(m.month.input, m.month.output, bench);

    for (const [win, saved] of [
      ["today", todaySaved],
      ["week", weekSaved],
      ["month", monthSaved],
    ]) {
      totals[win].input += m[win].input;
      totals[win].output += m[win].output;
      totals[win].tokens += m[win].tokens;
      totals[win].turns += m[win].turns;
      totals[win].savedUsd += saved;
    }

    const vsCloud = CLOUD_BENCHMARKS.slice(0, 4).map((b) => ({
      id: b.id,
      label: b.shortLabel,
      weekUsd: computeBenchmarkCostUsd(m.week.input, m.week.output, b),
    }));

    models.push({
      model: m.model,
      runtime: m.runtime,
      benchmark: bench,
      openRouter: m.openRouter,
      today: { ...m.today, savedUsd: todaySaved },
      week: { ...m.week, savedUsd: weekSaved },
      month: { ...m.month, savedUsd: monthSaved },
      vsCloud,
    });
  }

  models.sort((a, b) => b.week.savedUsd - a.week.savedUsd || b.week.tokens - a.week.tokens);

  const cloudComparisonWeek = CLOUD_BENCHMARKS.slice(0, 4).map((b) => ({
    id: b.id,
    label: b.shortLabel,
    fullLabel: b.label,
    savedUsd: computeBenchmarkCostUsd(totals.week.input, totals.week.output, b),
    todayUsd: computeBenchmarkCostUsd(totals.today.input, totals.today.output, b),
    monthUsd: computeBenchmarkCostUsd(totals.month.input, totals.month.output, b),
  }));

  // OpenRouter row: each local model at its own matched route's price. Cheaper
  // than any frontier tier, and the honest "what would this have cost me" figure.
  const priced = models.filter((m) => m.openRouter);
  const orUsd = { today: 0, week: 0, month: 0 };
  for (const m of priced) {
    for (const win of ["today", "week", "month"]) {
      orUsd[win] += computeRatesCostUsd(m[win].input, m[win].output, m.openRouter.inPerM, m.openRouter.outPerM);
    }
  }
  const orTokens = priced.reduce((a, m) => a + m.week.tokens, 0);
  if (priced.length > 0 && orTokens > 0) {
    cloudComparisonWeek.push({
      id: OPENROUTER_BASELINE,
      label: "OpenRouter",
      fullLabel: "OpenRouter (matched routes)",
      savedUsd: orUsd.week,
      todayUsd: orUsd.today,
      monthUsd: orUsd.month,
      models: priced.length,
    });
  }

  return {
    baseline,
    today: totals.today,
    week: totals.week,
    month: totals.month,
    models: models.slice(0, 6),
    partial,
    partialReasons: [...new Set(scans.flatMap((entry) => entry?.partialReasons || []))],
    cloudComparisonWeek,
    openRouter: {
      // True when at least one local model matched an OpenRouter route.
      available: priced.length > 0,
      // True when an OpenRouter price list was supplied (even if 0 models matched).
      catalogAvailable: catalogAvailable || priced.length > 0,
      pricedModels: priced.length,
      localModels: models.length,
      weekTokens: orTokens,
      weekUsd: orUsd.week,
      todayUsd: orUsd.today,
      monthUsd: orUsd.month,
    },
  };
}
