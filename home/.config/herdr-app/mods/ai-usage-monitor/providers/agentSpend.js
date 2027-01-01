// Per-tab spend: tokens and API-equivalent cost of the session each running
// agent terminal is on. Reads only numeric usage fields and model names from
// that one session's log (never message text), on the machine the agent runs on.
//
// Claude Code: ~/.claude/sessions/<pid>.json names the session the process is
// on, so the match is exact; its log is projects/*/<session>.jsonl plus the
// session's sub-agent logs. Codex: the rollout whose session_meta has the
// process's folder and starts when the process started (or the id passed to
// `codex resume`).
import { helperExitError } from "./runtime.js";
import { parseJsonPayload, runPython } from "./runtime.js";
import { PRICING_PY, SCAN_PY } from "./localTokens.js";

export const AGENT_SPEND_SCRIPT = `
import datetime, json, os, re, subprocess, sys, time
${PRICING_PY}
${SCAN_PY}
SCAN_SECONDS = 6.0  # well under the 18 s helper timeout

req = json.loads(sys.argv[1])
LIVE_PRICES.update(obj(req.get("prices")))
home = os.path.expanduser("~")

def expand(dirs, default):
    out = []
    for d in [x for x in (dirs if isinstance(dirs, list) else []) if isinstance(x, str)] + [default]:
        p = os.path.expanduser(d)
        if p not in out and os.path.isdir(p):
            out.append(p)
    return out

claude_dirs = expand(req.get("claudeDirs"), os.environ.get("CLAUDE_CONFIG_DIR") or "~/.claude")
codex_dirs = expand(req.get("codexDirs"), os.environ.get("CODEX_HOME") or "~/.codex")

def proc_start(pid):
    try:
        out = subprocess.run(["ps", "-o", "lstart=", "-p", str(int(pid))], capture_output=True, text=True, timeout=5, env=dict(os.environ, LC_ALL="C", LANG="C")).stdout.strip()
        return time.mktime(time.strptime(" ".join(out.split()), "%a %b %d %H:%M:%S %Y")) if out else 0.0
    except Exception:
        return 0.0

def proc_rss_mb(pid):
    try:
        out = subprocess.run(["ps", "-o", "rss=", "-p", str(int(pid))], capture_output=True, text=True, timeout=5).stdout.strip()
        kb = int(out.split()[0]) if out else 0
        return round(kb / 1024.0, 1) if kb > 0 else 0.0
    except Exception:
        return 0.0

UUID_RE = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")

def proc_cwd(pid):
    try:
        return os.readlink("/proc/%d/cwd" % int(pid))
    except OSError:
        pass
    try:
        out = subprocess.run(["lsof", "-a", "-p", str(int(pid)), "-d", "cwd", "-Fn"], capture_output=True, text=True, timeout=5).stdout
        for line in out.splitlines():
            if line.startswith("n") and len(line) > 1:
                return line[1:]
    except Exception:
        pass
    return ""

def proc_session_id(pid):
    try:
        with open("/proc/%d/cmdline" % int(pid), "rb") as f:
            raw = f.read(65536).decode("utf-8", errors="ignore")
        for arg in raw.split("\\x00"):
            if UUID_RE.fullmatch(arg):
                return arg
    except OSError:
        pass
    try:
        out = subprocess.run(["ps", "-o", "args=", "-p", str(int(pid))], capture_output=True, text=True, timeout=5).stdout
        m = UUID_RE.search(out)
        if m:
            return m.group(0)
    except Exception:
        pass
    return ""

def bucket():
    return {
        "input": 0, "cacheRead": 0, "cacheWrite": 0, "output": 0,
        "costUsd": 0.0, "turns": 0, "model": None, "lastAt": 0.0,
        "contextTokens": 0, "contextWindow": 0, "contextAt": 0.0,
        "cacheTtlMs": 0, "cacheAt": 0.0,
    }

def context_window_for_model(model, observed=0):
    m = str(model or "").lower()
    if "[1m]" in m or "gemini" in m or any(k in m for k in ("neon", "carbon", "argon", "hydrogen")):
        return 1_000_000
    if "claude" in m or any(k in m for k in ("opus", "sonnet", "haiku", "fable", "mythos")):
        return 1_000_000 if observed > 200_000 else 200_000
    if "gpt-" in m or "codex" in m or "o1" in m or "o3" in m:
        return 400_000 if observed > 272_000 else 272_000
    return 1_000_000 if observed > 200_000 else 200_000

def add(b, model, inp, cr, cw, out, ts):
    b["input"] += inp; b["cacheRead"] += cr; b["cacheWrite"] += cw; b["output"] += out
    b["costUsd"] += calc_cost(model, inp, cr, cw, out, ts)
    b["turns"] += 1
    if ts >= b["lastAt"]:
        b["lastAt"] = ts
        b["model"] = model

def claude_files(pid):
    for d in claude_dirs:
        sid = text(obj(read_json_file(os.path.join(d, "sessions", "%d.json" % int(pid)), 1024 * 1024)).get("sessionId"))
        if not re.fullmatch(r"[0-9a-fA-F-]{8,64}", sid):
            continue
        main_files = find_files(d, "projects/*/" + sid + ".jsonl")
        sub_files = find_files(d, "projects/*/" + sid + "/subagents/*.jsonl")
        if main_files or sub_files:
            return main_files, sub_files
    return [], []

# Records: [dedupe key, ts, model, input, cache_read, cache_write, output, cache ttl ms]
def h_claude_spend(d, path):
    msg = obj(d.get("message"))
    u = msg.get("usage")
    if not isinstance(u, dict):
        return []
    model = clean_model_name(text(msg.get("model")), "claude")
    if model.startswith("<"):
        return []
    ts = parse_ts(d.get("timestamp"))
    mid = text(msg.get("id")) or text(d.get("uuid")) or "%s:%s" % (path, ts)
    inp = num(u.get("input_tokens"))
    cr = num(u.get("cache_read_input_tokens"))
    cw = num(u.get("cache_creation_input_tokens"))
    out = num(u.get("output_tokens"))
    cc = u.get("cache_creation")
    ttl = 3600000 if isinstance(cc, dict) and num(cc.get("ephemeral_1h_input_tokens")) > 0 else (300000 if (cr > 0 or cw > 0) else 0)
    return [[mid, ts, model, inp, cr, cw, out, ttl]]

def claude_usage(main_files, sub_files):
    b = bucket()
    seen = {}
    for is_main, files in ((True, main_files), (False, sub_files)):
        for path, st in files:
            for r in scan_lines(state, "claude|" + path, path, st, lambda d, ctx, p=path: h_claude_spend(d, p), {}, [b'"usage"']):
                seen[r[0]] = (is_main, r)
    for is_main, r in seen.values():
        if not isinstance(r, list) or len(r) != 8:
            continue
        _k, ts, model, inp, cr, cw, out, ttl = r
        if inp + cr + cw + out > 0:
            add(b, model, inp, cr, cw, out, ts)
            if is_main:
                ctx = inp + cr + cw
                if ctx > 0 and ts >= b["contextAt"]:
                    b["contextAt"] = ts
                    b["contextTokens"] = ctx
                    b["contextWindow"] = context_window_for_model(model, ctx)
                if ttl > 0 and ts >= b["cacheAt"]:
                    b["cacheAt"] = ts
                    b["cacheTtlMs"] = ttl
    return b

CODEX_START_BEFORE = 5
CODEX_START_AFTER = 15

def norm_cwd(path):
    if not path:
        return ""
    try:
        return os.path.realpath(path)
    except OSError:
        return os.path.normpath(path)

def codex_meta(path):
    f = open_regular(path)
    if f is None:
        return 0.0, "", False
    try:
        with f:
            d = json.loads(f.readline(MAX_LINE_BYTES).decode("utf-8", "ignore"))
        p = obj(d.get("payload"))
        src = p.get("source")
        is_sub = (isinstance(src, dict) and "subagent" in src) or bool(p.get("parent_thread_id"))
        return parse_ts(p.get("timestamp") or d.get("timestamp")), norm_cwd(text(p.get("cwd"), 4096)), is_sub
    except Exception:
        return 0.0, "", False

def codex_candidates(since):
    out = []
    today = datetime.date.today()
    min_day = today - datetime.timedelta(days=30)
    if since and since > 86400:
        try:
            day = max(min_day, datetime.date.fromtimestamp(since - 86400))
        except (OSError, OverflowError, ValueError):
            day = min_day
    else:
        day = today
    end = today + datetime.timedelta(days=1)
    while day <= end and not scan_over():
        for d in codex_dirs:
            out += find_files(d, "sessions/%04d/%02d/%02d/*.jsonl" % (day.year, day.month, day.day))
        day += datetime.timedelta(days=1)
    return out

# Records: [None, ts, model, input, cache_read, cache_write, output, raw input, context window]
def h_codex_spend(d, ctx):
    p = d.get("payload")
    if not isinstance(p, dict):
        return []
    if d.get("type") == "turn_context" and p.get("model"):
        ctx["model"] = clean_model_name(text(p.get("model")), ctx["model"])
    elif p.get("type") == "token_count" and isinstance(p.get("info"), dict):
        info = p["info"]
        tot = num(obj(info.get("total_token_usage")).get("total_tokens"))
        if tot <= 0 or tot == ctx["last"]:
            return []
        ctx["last"] = tot
        u = obj(info.get("last_token_usage"))
        raw_in = num(u.get("input_tokens"))
        cr = num(u.get("cached_input_tokens"))
        return [[None, parse_ts(d.get("timestamp")), ctx["model"], max(0, raw_in - cr), cr,
                 num(u.get("cache_write_input_tokens")), num(u.get("output_tokens")), raw_in,
                 num(info.get("model_context_window"))]]
    return []

def codex_usage(path, st):
    b = bucket()
    recs = scan_lines(state, "codex|" + path, path, st, h_codex_spend, {"model": "codex", "last": -1},
                      [b"token_count", b"turn_context"])
    for r in recs:
        if not isinstance(r, list) or len(r) != 9:
            continue
        _k, ts, model, inp, cr, cw, out, raw_in, win = r
        add(b, model, inp, cr, cw, out, ts)
        if raw_in > 0 and ts >= b["contextAt"]:
            b["contextAt"] = ts
            b["contextTokens"] = raw_in
            b["contextWindow"] = win if win > 0 else context_window_for_model(model, raw_in)
    return b

agy_brain = os.path.join(home, ".gemini", "antigravity-cli", "brain")

def agy_meta(path):
    f = open_regular(path)
    if f is None:
        return 0.0
    try:
        with f:
            for _ in range(2000):
                if scan_over():
                    break
                line = f.readline(MAX_LINE_BYTES)
                if not line:
                    break
                SCAN_BYTES[0] -= len(line)
                if b'"created_at"' in line:
                    try:
                        d = json.loads(line.decode("utf-8", "ignore"))
                    except ValueError:
                        continue
                    ts = parse_ts(obj(d).get("created_at"))
                    if ts > 0:
                        return ts
    except Exception:
        pass
    return 0.0

# Records: [None, ts, model, input, cache_read, output]
def h_agy_spend(d, ctx):
    if d.get("type") != "PLANNER_RESPONSE":
        return []
    inp = num(d.get("input_tokens"))
    cr = num(d.get("cache_read_tokens"))
    out = num(d.get("output_tokens"))
    if inp + cr + out <= 0:
        return []
    return [[None, parse_ts(d.get("created_at")), clean_model_name(text(d.get("model")), "gemini"), inp, cr, out]]

def agy_usage(path, st):
    b = bucket()
    for r in scan_lines(state, "agy|" + path, path, st, h_agy_spend, {}, [b'"input_tokens"']):
        if not isinstance(r, list) or len(r) != 6:
            continue
        _k, ts, model, inp, cr, out = r
        add(b, model, inp, cr, 0, out, ts)
        ctx = inp + cr
        if ctx > 0 and ts >= b["contextAt"]:
            b["contextAt"] = ts
            b["contextTokens"] = ctx
            b["contextWindow"] = context_window_for_model(model, ctx)
    return b

# Session logs read before stay cached for 6 hours, so each tab's log is read
# only from where the last poll stopped.
state = ScanState("agent-spend-v1.json", keep_secs=6 * 3600)

agents = [a for a in (req.get("agents") if isinstance(req.get("agents"), list) else []) if isinstance(a, dict) and isinstance(a.get("key"), str)]
rss_by_key = {}
for a in agents:
    try:
        pid = a.get("pid")
        a["started"] = proc_start(pid) if pid else 0.0
        if pid:
            mb = proc_rss_mb(pid)
            if mb > 0:
                rss_by_key[a["key"]] = mb
        if a.get("kind") in ("codex", "antigravity") and pid:
            if a.get("kind") == "codex" and not a.get("cwd"):
                a["cwd"] = proc_cwd(pid) or None
            if not a.get("sessionId"):
                a["sessionId"] = proc_session_id(pid) or None
    except Exception:
        a["started"] = 0.0

result = {}
claimed = set()
codex_agents = [a for a in agents if a.get("kind") == "codex"]
unmatched_codex = []
for a in codex_agents:
    try:
        session_id = text(a.get("sessionId"))
        found = None
        if UUID_RE.fullmatch(session_id):
            for d in codex_dirs:
                hits = find_files(d, "sessions/*/*/*/*%s.jsonl" % session_id)
                if hits:
                    found = hits[0]
                    break
        if found:
            claimed.add(found[0])
            result[a["key"]] = codex_usage(*found)
        elif a["started"]:
            unmatched_codex.append(a)
    except Exception:
        continue

if unmatched_codex:
    metas = {}
    earliest_codex = min(a["started"] for a in unmatched_codex)
    cached_codex_candidates = codex_candidates(earliest_codex)
    elig_by_key = {}
    owners_by_path = {}
    for a in unmatched_codex:
        try:
            a_cwd = norm_cwd(a.get("cwd"))
            lo = a["started"] - CODEX_START_BEFORE
            hi = a["started"] + CODEX_START_AFTER
            matches = []
            for c, st in cached_codex_candidates:
                if c in claimed:
                    continue
                if c not in metas:
                    metas[c] = codex_meta(c)
                ts, r_cwd, is_sub = metas[c]
                if is_sub or ts <= 0 or ts < lo or ts > hi:
                    continue
                if a_cwd and r_cwd != a_cwd:
                    continue
                matches.append((c, st))
                owners_by_path.setdefault(c, []).append(a["key"])
            elig_by_key[a["key"]] = matches
        except Exception:
            continue
    for a in unmatched_codex:
        try:
            matches = elig_by_key.get(a["key"]) or []
            if len(matches) != 1:
                continue
            c, st = matches[0]
            if len(owners_by_path.get(c) or []) != 1:
                continue
            claimed.add(c)
            result[a["key"]] = codex_usage(c, st)
        except Exception:
            continue

for a in agents:
    if a.get("kind") == "claude" and a.get("pid"):
        try:
            main_files, sub_files = claude_files(a["pid"])
            if main_files or sub_files:
                result[a["key"]] = claude_usage(main_files, sub_files)
        except Exception:
            continue

agy_agents = sorted([a for a in agents if a.get("kind") == "antigravity"], key=lambda a: -a["started"])
if agy_agents:
    agy_files = find_files(agy_brain, "*/.system_generated/logs/transcript.jsonl")
    agy_metas = {}
    for a in agy_agents:
        try:
            sid = text(a.get("sessionId"))
            found = None
            if UUID_RE.fullmatch(sid):
                found = next(((c, st) for c, st in agy_files if os.path.basename(os.path.dirname(os.path.dirname(os.path.dirname(c)))) == sid), None)
            if not found and a["started"]:
                best = None
                for c, st in agy_files:
                    if c in claimed or st.st_mtime < a["started"] - 10:
                        continue
                    if c not in agy_metas:
                        agy_metas[c] = agy_meta(c)
                    ts = agy_metas[c]
                    if ts and ts < a["started"] - 10:
                        continue
                    if best is None or st.st_mtime > best[0]:
                        best = (st.st_mtime, (c, st))
                found = best[1] if best else None
            if found:
                claimed.add(found[0])
                b = agy_usage(*found)
                if b["turns"] > 0:
                    result[a["key"]] = b
        except Exception:
            continue

state.save()

out = {}
for key, b in result.items():
    tok = b["input"] + b["cacheRead"] + b["cacheWrite"] + b["output"]
    out[key] = {
        "tokens": tok, "input": b["input"], "cacheRead": b["cacheRead"], "cacheWrite": b["cacheWrite"],
        "output": b["output"], "costUsd": round(b["costUsd"], 4), "turns": b["turns"],
        "model": short_model(b["model"]) if b["model"] else None,
        "lastAt": int(b["lastAt"] * 1000) if b["lastAt"] else None,
        "contextTokens": b["contextTokens"] or 0,
        "contextWindow": b["contextWindow"] or 0,
        "cacheTtlMs": b["cacheTtlMs"] or 0,
        "cacheAt": int(b["cacheAt"] * 1000) if b["cacheAt"] else None,
        "rssMb": rss_by_key.get(key) or 0,
    }
for key, mb in rss_by_key.items():
    if key not in out and mb > 0:
        out[key] = {
            "tokens": 0, "input": 0, "cacheRead": 0, "cacheWrite": 0, "output": 0,
            "costUsd": 0.0, "turns": 0, "model": None, "lastAt": None,
            "contextTokens": 0, "contextWindow": 0, "cacheTtlMs": 0, "cacheAt": None,
            "rssMb": mb,
        }
print(json.dumps({"ok": True, "byKey": out}))
`;

/** Which session-log reader fits an agent's reported app or program, if any. */
export function spendKind(agent) {
  const s = `${agent?.app || ""} ${agent?.program?.key || ""} ${agent?.program?.name || ""}`.toLowerCase();
  if (/claude/.test(s)) return "claude";
  if (/codex/.test(s)) return "codex";
  if (/\b(agy|antigravity)\b/.test(s)) return "antigravity";
  return null;
}

/**
 * `agents`: [{ key, kind, pid, cwd, sessionId }] for one machine. Resolves
 * { byKey: { key: { tokens, costUsd, model, turns, lastAt, ... } } }.
 */
export async function fetchAgentSpend({ exec, machine, agents, claudeDirs = [], codexDirs = [], prices = null }) {
  const res = await runPython(
    exec,
    machine,
    AGENT_SPEND_SCRIPT,
    [JSON.stringify({ agents, claudeDirs, codexDirs, prices: prices || {} })],
    18000,
  );
  if (res.code !== 0) {
    throw helperExitError(res, "Agent spend");
  }
  const payload = parseJsonPayload(res.stdout, "agent spend");
  return { byKey: payload.byKey || {} };
}
