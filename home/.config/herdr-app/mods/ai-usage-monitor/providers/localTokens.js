import { parseJsonPayload, runPython, helperExitError } from "./runtime.js";

// Parses local Claude Code, Codex, and Antigravity numeric token usage logs on-device
// (never reads prompt text — only numeric token counters, model names, timestamps, and
// project folder basenames) for Today, Last 7 Days, and Month-to-Date (MTD):
// - Total tokens, cache hit %, API-equivalent USD ("Subscription ROI")
// - Top models by 7d API-equivalent cost
// - Per-project today & 7d breakdown (matched against the active Herdr space folder)
/** Python helpers shared by the log readers: reference API prices, cost, timestamps. */
export const PRICING_PY = `
# Per-million-token reference API pricing (USD): (input, cache_read, cache_write, output).
# Standard (non-batch) list prices, checked 2026-12-03 against platform.claude.com/docs/en/about-claude/pricing,
# developers.openai.com/api/docs/pricing and aistudio.google.com/docs/pricing. cache_write is the shortest
# cache tier (Claude 5m, OpenAI 30m); Gemini bills cache storage instead, so writes count as input.
import re as _re

CLAUDE_RATES = {
    # family: [(min version, rates)], newest first; a version picks the first entry at or below it
    "fable": [(5.2, (8.0, 0.2, 10.0, 40.0)), (5.1, (10.0, 0.25, 12.5, 50.0)), (0.0, (10.0, 1.0, 12.5, 50.0))],
    "opus": [(5.5, (4.0, 0.2, 5.0, 20.0)), (4.5, (5.0, 0.5, 6.25, 25.0)), (0.0, (15.0, 1.5, 18.75, 75.0))],
    "sonnet": [(5.5, (2.0, 0.1, 2.5, 10.0)), (5.0, (2.0, 0.2, 2.5, 10.0)), (0.0, (3.0, 0.3, 3.75, 15.0))],
    "haiku": [(5.5, (0.1, 0.01, 0.125, 0.5)), (4.5, (1.0, 0.1, 1.25, 5.0)), (3.5, (0.8, 0.08, 1.0, 4.0)),
              (0.0, (0.25, 0.03, 0.3, 1.25))],
}
CLAUDE_RATES["mythos"] = CLAUDE_RATES["fable"]
HAIKU_55_LONG = (0.5, 0.05, 0.625, 2.5)  # Haiku 5.5 prompts over 100k tokens

# (version, tier, rates, has long-context tier above 272k: 2x input/cache, 1.5x output)
OPENAI_RATES = [
    (6.2, "astra", (8.0, 0.4, 10.0, 40.0), True),
    (6.2, "sol", (2.0, 0.1, 2.5, 10.0), True),
    (6.1, "sol", (2.0, 0.1, 2.5, 10.0), True),
    (6.1, "terra", (1.0, 0.05, 1.25, 5.0), True),
    (6.0, "astra", (10.0, 1.0, 12.5, 50.0), True),
    (6.0, "sol", (2.0, 0.2, 2.5, 10.0), True),
    (6.0, "luna", (0.1, 0.01, 0.125, 0.5), True),
    (5.6, "sol", (5.0, 0.5, 6.25, 30.0), True),
    (5.6, "terra", (2.0, 0.2, 2.5, 12.0), True),
    (5.6, "luna", (0.2, 0.02, 0.25, 1.2), True),
    (5.5, "", (5.0, 0.5, 5.0, 30.0), True),
    (5.5, "pro", (30.0, 30.0, 30.0, 180.0), True),
    (5.4, "", (2.5, 0.25, 2.5, 15.0), True),
    (5.4, "pro", (30.0, 30.0, 30.0, 180.0), True),
    (5.4, "mini", (0.75, 0.075, 0.75, 4.5), False),
    (5.4, "nano", (0.2, 0.02, 0.2, 1.25), False),
    (5.3, "", (1.75, 0.175, 1.75, 14.0), False),  # gpt-5.3-codex
    (5.2, "", (1.75, 0.175, 1.75, 14.0), False),
    (5.2, "pro", (21.0, 21.0, 21.0, 168.0), False),
    (5.0, "", (1.25, 0.125, 1.25, 10.0), False),
    (5.0, "pro", (15.0, 15.0, 15.0, 120.0), False),
    (5.0, "mini", (0.25, 0.025, 0.25, 2.0), False),
    (5.0, "nano", (0.05, 0.005, 0.05, 0.4), False),
]

GEMINI_FLASH_2026 = (0.75, 0.075, 0.75, 3.75)
GEMINI_FLASH_2027 = (1.5, 0.15, 1.5, 7.5)  # Gemini 3.6 / 3.8 Flash from 2027-01-01
GEMINI_FLASH_RISE = 1798761600.0  # 2027-01-01T00:00:00Z

def _ver(m, pattern):
    hit = _re.search(pattern, m)
    if not hit:
        return None
    major = int(hit.group(1))
    minor = hit.group(2)
    return major + (int(minor) / 10.0 if minor else 0.0)

def _long(rates):
    return (rates[0] * 2, rates[1] * 2, rates[2] * 2, rates[3] * 1.5)

# Current list prices from models.dev when the mod passes them in (see priceList.js):
# { model id: [input, cache_read, cache_write, output, tier_above, tier_rates] }. Exact ids
# only; anything it doesn't list uses the table above.
LIVE_PRICES = {}

def _live_rates(m, prompt):
    if not LIVE_PRICES:
        return None
    k = _re.sub(r"\\[[^\\]]*\\]$", "", m.strip())
    k = k.rsplit("/", 1)[-1]
    for cand in (k, _re.sub(r"-\\d{8}$", "", k), _re.sub(r"-(minimal|low|medium|high|xhigh|max)$", "", k)):
        row = LIVE_PRICES.get(cand)
        if isinstance(row, list) and len(row) >= 4 and all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in row[:4]):
            tier = row[5] if len(row) > 5 else None
            thresh = row[4] if len(row) > 4 else 0
            if (isinstance(tier, list) and len(tier) >= 4
                    and all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in tier[:4])
                    and isinstance(thresh, (int, float)) and not isinstance(thresh, bool)
                    and thresh > 0 and prompt > thresh):
                return tuple(float(x) for x in tier[:4])
            return tuple(float(x) for x in row[:4])
    return None

def model_rates(model, prompt=0, ts=0.0):
    m = str(model or "").lower()
    live = _live_rates(m, prompt)
    if live:
        return live
    for fam, table in CLAUDE_RATES.items():
        if fam not in m:
            continue
        # claude-opus-5-5, claude-opus-4-1-20250805, claude-3-5-sonnet-20241022
        v = _ver(m, fam + r"[-_. ]?(\\d)(?!\\d)(?:[-_.](\\d)(?!\\d))?")
        if v is None:
            v = _ver(m, r"claude-(\\d)(?:[-.](\\d)(?!\\d))?-" + fam)
        if v is None:
            v = 99.0
        for min_v, rates in table:
            if v >= min_v:
                if fam == "haiku" and min_v == 5.5 and prompt > 100_000:
                    return HAIKU_55_LONG
                return rates
    if "gemini" in m or any(k in m for k in ("neon", "carbon", "argon", "hydrogen")):
        if "carbon" in m or "argon" in m:
            return (4.0, 0.2, 4.0, 20.0)
        if "hydrogen" in m:
            return (1.5, 0.075, 1.5, 7.5)
        if "neon" in m:
            return (3.0, 0.15, 3.0, 15.0)
        if "live" in m:
            return (0.75, 0.75, 0.75, 4.5)
        v = _ver(m, r"gemini-(\\d)(?:\\.(\\d))?") or 4.0
        if "flash-lite" in m or "flash-8b" in m:
            return (0.3, 0.03, 0.3, 2.5) if v >= 3.5 else (0.25, 0.025, 0.25, 1.5)
        if "flash" in m:
            if v >= 3.6:
                return GEMINI_FLASH_2027 if (ts or time.time()) >= GEMINI_FLASH_RISE else GEMINI_FLASH_2026
            return (0.5, 0.05, 0.5, 3.0)
        if "pro" in m:
            return (4.0, 0.4, 4.0, 18.0) if prompt > 200_000 else (2.0, 0.2, 2.0, 12.0)
        return (3.0, 0.15, 3.0, 15.0)  # unknown Gemini 4 model: Neon
    v = _ver(m, r"gpt-(\\d)(?:\\.(\\d))?")
    if v is not None and v >= 5:
        tier = ""
        for t in ("astra", "sol", "terra", "luna", "pro", "mini", "nano"):
            if t in m:
                tier = t
                break
        rows = [r for r in OPENAI_RATES if r[1] == tier] or [r for r in OPENAI_RATES if r[1] == ""]
        older = [r for r in rows if r[0] <= v + 1e-9]
        row = max(older, key=lambda r: r[0]) if older else min(rows, key=lambda r: r[0])
        return _long(row[2]) if row[3] and prompt > 272_000 else row[2]
    if "o3" in m or "o1" in m:
        return (10.0, 2.5, 10.0, 40.0)
    if "mini" in m or "nano" in m:
        return (0.25, 0.025, 0.25, 2.0)
    if "codex" in m or "gpt-4" in m:
        return (2.5, 0.25, 2.5, 10.0)
    return (3.0, 0.3, 3.75, 15.0)

def clean_model_name(model, fallback="unknown"):
    s = str(model or fallback).strip()
    if s.startswith(("/", "~/", "\\\\")) or _re.match(r"^[A-Za-z]:[\\\\/]", s):
        s = _re.split(r"[\\\\/]", s.rstrip("/\\\\"))[-1]
    return (s or fallback)[:120]

def short_model(model):
    m = clean_model_name(model, "unknown")
    if len(m) > 26:
        m = m[:25] + "…"
    return m

def calc_cost(model, inp, cache_read, cache_write, out, ts=0.0):
    # Prices apply per request; the prompt size picks long-context tiers.
    r_in, r_cr, r_cw, r_out = model_rates(model, inp + cache_read + cache_write, ts)
    return (inp * r_in + cache_read * r_cr + cache_write * r_cw + out * r_out) / 1_000_000.0

def calc_cache_saved(model, inp, cache_read, cache_write, ts=0.0):
    if cache_read <= 0:
        return 0.0
    r_in, r_cr, _r_cw, _r_out = model_rates(model, inp + cache_read + cache_write, ts)
    return (cache_read * max(0.0, r_in - r_cr)) / 1_000_000.0

def parse_ts(val):
    # Seconds since the epoch, or 0.0 for anything that isn't a usable time.
    if not val or isinstance(val, bool):
        return 0.0
    if isinstance(val, (int, float)):
        v = float(val)
        v = v / 1000.0 if v > 1e12 else v
        return v if 0 < v < 4102444800 else 0.0
    try:
        s = str(val)[:64].strip()
        if _re.fullmatch(r"\\d+(?:\\.\\d+)?", s):
            v = float(s)
            v = v / 1000.0 if v > 1e12 else v
            return v if 0 < v < 4102444800 else 0.0
        s = _re.sub(r"[zZ]$", "+00:00", s)
        s = _re.sub(r"([+-]\\d{2})(\\d{2})$", r"\\1:\\2", s)
        # Python 3.9's fromisoformat takes only 3 or 6 fractional digits.
        s = _re.sub(r"\\.(\\d+)", lambda m: "." + (m.group(1) + "000000")[:6], s, count=1)
        v = datetime.datetime.fromisoformat(s).timestamp()
        return v if 0 < v < 4102444800 else 0.0
    except Exception:
        return 0.0
`;

/**
 * Python helpers for reading usage logs: regular files under the intended roots
 * only (no symlinks followed), per-record validation so one malformed row is
 * skipped instead of failing the scan, bounded time/bytes per run, and per-file
 * progress kept in ~/.cache/ai-usage-monitor so a growing log is read only from
 * where the last run stopped (a replaced or truncated file is read again).
 */
const LOG_CACHE_IO_PY = `
import fcntl as _lock, os as _sos, secrets as _secrets, stat as _sstat
from contextlib import contextmanager as _contextmanager

def cache_directory():
    base = _sos.environ.get("XDG_CACHE_HOME") or _sos.path.join(_sos.path.expanduser("~"), ".cache")
    return _sos.path.join(base, "ai-usage-monitor")

@_contextmanager
def cache_handle(path, create=False):
    if create:
        _sos.makedirs(path, mode=0o700, exist_ok=True)
    fd = _sos.open(path, _sos.O_RDONLY | _sos.O_DIRECTORY | _sos.O_NOFOLLOW)
    try:
        st = _sos.fstat(fd)
        if st.st_uid != _sos.getuid():
            raise PermissionError()
        if create and st.st_mode & 0o077:
            _sos.fchmod(fd, 0o700)
        yield fd
    finally:
        _sos.close(fd)

def cache_read(fd, name, limit):
    try:
        child = _sos.open(name, _sos.O_RDONLY | _sos.O_NOFOLLOW | _sos.O_NONBLOCK, dir_fd=fd)
    except FileNotFoundError:
        return None
    with _sos.fdopen(child, "rb") as f:
        if not _sstat.S_ISREG(_sos.fstat(f.fileno()).st_mode):
            raise ValueError()
        return f.read(limit + 1)

def cache_temp(parent):
    name = ".state-" + _secrets.token_hex(16)
    return name, _sos.open(name, _sos.O_WRONLY | _sos.O_CREAT | _sos.O_EXCL, 0o600, dir_fd=parent)
`;

export const SCAN_PY = `${LOG_CACHE_IO_PY}
# Shared log-scanning helpers: bounded work, regular files only, and per-file
# progress kept between runs so a growing log is read from where it stopped.
import fnmatch as _fnmatch, hashlib as _hashlib, json as _sjson, os as _sos, stat as _sstat
import time as _stime

MAX_JSON_BYTES = 64 * 1024 * 1024    # whole-file JSON logs larger than this are skipped
MAX_LINE_BYTES = 8 * 1024 * 1024     # a longer JSONL record is skipped
MAX_FILES = 50000                    # per discovery root
MAX_STATE_BYTES = 64 * 1024 * 1024
SCAN_START = _stime.monotonic()
SCAN_SECONDS = 6.0                   # stop reading new bytes after this (well under the 20 s helper timeout: state load/save and totals come on top); the rest is read next run
SCAN_BYTES = [1024 * 1024 * 1024]    # and after this many bytes
scan_partial = [False]
scan_incomplete = [False]
partial_reasons = set()
discovery_state = None
STATE_VERSION = 4
STATE_SHARDS = 16                    # progress is split by key hash; only changed shards are rewritten

def mark_partial(reason, incomplete=False):
    scan_partial[0] = True
    if incomplete:
        scan_incomplete[0] = True
    partial_reasons.add(reason)

SAVE_RESERVE = [0.0]                 # seconds kept free for writing the progress cache (set from its load time)
MIN_DISCOVERY_STEPS = 512            # entries examined per directory listing even past the discovery window

def scan_over():
    if SCAN_BYTES[0] <= 0 or _stime.monotonic() - SCAN_START > SCAN_SECONDS - SAVE_RESERVE[0]:
        mark_partial("scan budget", incomplete=True)
        return True
    return False

def num(v):
    """A non-negative token count, or 0 for anything that isn't one."""
    if v is None or isinstance(v, bool):
        return 0
    if isinstance(v, int):
        return v if 0 <= v < 10 ** 15 else 0
    if isinstance(v, float):
        return int(v) if 0 <= v < 1e15 else 0
    if isinstance(v, str):
        s = v.strip()
        return int(s) if s.isascii() and s.isdigit() and len(s) < 16 else 0
    return 0

def text(v, limit=400):
    return v[:limit] if isinstance(v, str) else ""

def obj(v):
    return v if isinstance(v, dict) else {}

def each(items, fn):
    """fn(item) -> list of records, per item; one bad item never stops the rest."""
    out = []
    if not isinstance(items, list):
        return out
    for item in items:
        try:
            got = fn(item)
        except Exception:
            continue
        if got:
            out.extend(got)
    return out

def _name_ok(name, pat):
    if name.startswith(".") and not pat.startswith("."):
        return False
    return _fnmatch.fnmatchcase(name, pat)

def list_directory(directory):
    """Sorted names in a directory, or None when the scan budget ran out while
    listing (checked as entries stream in, not only after a full listdir)."""
    names = []
    with _sos.scandir(directory) as it:
        for n, entry in enumerate(it):
            if n % 4096 == 4095 and scan_over():
                return None
            names.append(entry.name)
    names.sort()
    return names

def find_files(root, pattern):
    """Walk physical directories, resuming from numeric positions in sorted siblings."""
    root = _sos.path.abspath(root)
    if _sos.path.realpath(root) != root:
        mark_partial("symlinked log directory")
        return []
    recursive = pattern.startswith("**/")
    parts = [pattern[3:]] if recursive else pattern.split("/")
    cursor_key = _hashlib.sha256(_sos.fsencode(root + "|" + pattern)).hexdigest()
    cursor = tuple(discovery_state.cursors.get(cursor_key, [])) if discovery_state is not None else ()
    if cursor:
        mark_partial("paged discovery", incomplete=True)
    progress = cursor
    out = []
    # Reserve most of each scan for reading records, even on a large directory.
    deadline = _stime.monotonic() + min(0.5, SCAN_SECONDS / 8)
    stack = [(root, (), 0, None)]
    complete = True
    while stack:
        if scan_over() or _stime.monotonic() >= deadline:
            complete = False
            break
        directory, prefix, start, names = stack.pop()
        depth = len(prefix)
        if cursor[:depth] == prefix and len(cursor) > depth:
            start = max(start, cursor[depth] if len(cursor) > depth + 1 else cursor[depth] + 1)
        try:
            if _sos.path.realpath(directory) != directory:
                mark_partial("symlinked log directory")
                continue
            if names is None:
                names = list_directory(directory)
                if names is None:
                    complete = False
                    break
        except FileNotFoundError:
            continue
        except OSError:
            mark_partial("unreadable log directory")
            continue
        # A listing that used up the discovery window still advances by at least
        # MIN_DISCOVERY_STEPS entries, so a huge flat folder can't stall forever.
        floor = start + MIN_DISCOVERY_STEPS
        for index in range(start, len(names)):
            if scan_over() or (_stime.monotonic() >= deadline and index >= floor):
                if index > start:
                    progress = prefix + (index - 1,)
                complete = False
                break
            name = names[index]
            expected = parts[0] if recursive else parts[depth]
            location = prefix + (index,)
            path = _sos.path.join(directory, name)
            try:
                st = _sos.lstat(path)
            except OSError:
                progress = location
                continue
            if _sstat.S_ISDIR(st.st_mode) and (
                    recursive and not name.startswith(".") or
                    not recursive and depth < len(parts) - 1 and _name_ok(name, expected)):
                stack.append((directory, prefix, index + 1, names))
                stack.append((path, location, 0, None))
                break
            progress = location
            if _sstat.S_ISREG(st.st_mode) and (recursive or depth == len(parts) - 1) and _name_ok(name, expected):
                out.append((path, st))
                if len(out) == MAX_FILES:
                    complete = False
                    break
        if not complete:
            break
    if not complete:
        mark_partial("paged discovery", incomplete=True)
    if discovery_state is not None:
        discovery_state.set_cursor(cursor_key, list(progress) if not complete and progress else None)
    return out

def regular_stat(path):
    try:
        st = _sos.lstat(path)
    except OSError:
        return None
    return st if _sstat.S_ISREG(st.st_mode) else None

def open_regular(path):
    """Binary file object for a regular file, without following a final symlink
    or blocking on a FIFO or device; None otherwise."""
    flags = _sos.O_RDONLY | getattr(_sos, "O_NOFOLLOW", 0) | getattr(_sos, "O_NONBLOCK", 0)
    try:
        fd = _sos.open(path, flags)
    except OSError:
        return None
    try:
        if _sstat.S_ISREG(_sos.fstat(fd).st_mode):
            return _sos.fdopen(fd, "rb")
    except Exception:
        pass
    try:
        _sos.close(fd)
    except OSError:
        pass
    return None

def read_json_file(path, limit=MAX_JSON_BYTES):
    f = open_regular(path)
    if f is None:
        return None
    try:
        with f:
            raw = f.read(limit + 1)
        if len(raw) > limit:
            return None
        SCAN_BYTES[0] -= len(raw)
        return _sjson.loads(raw.decode("utf-8", "ignore"))
    except Exception:
        return None

def _mtime_ns(st):
    return getattr(st, "st_mtime_ns", int(st.st_mtime * 1e9))

def _same_file(ent, st):
    return isinstance(ent, dict) and ent.get("dev") == st.st_dev and ent.get("ino") == st.st_ino

def _head_hash(f, n):
    f.seek(0)
    start = f.read(min(n, 4096))
    f.seek(max(0, n - 4096))
    end = f.read(min(n, 4096))
    return _hashlib.sha256(start + end).hexdigest()[:32]

def _keep(recs, cutoff):
    out = []
    if not isinstance(recs, list):
        return out
    for r in recs:
        try:
            if not isinstance(r, list) or len(r) < 2:
                continue
            ts = r[1]
            if not isinstance(ts, (int, float)) or isinstance(ts, bool):
                continue
            if cutoff is None or ts >= cutoff:
                out.append(r)
        except Exception:
            continue
    return out

class ScanState:
    """Per-file progress between runs, in ~/.cache/ai-usage-monitor/ (0600).
    Keyed by hashes of log file paths, and holds numeric usage, model names,
    timestamps and project folder names; never message text. Losing it only
    costs a full reread.

    Storage: <name> holds the discovery cursors; <name>.s0 … <name>.sf hold the
    per-file entries, split by the first hex digit of their key, so a scan that
    touched a few active logs rewrites only their shards instead of the whole
    cache (STATE_SHARDS files of at most MAX_STATE_BYTES / STATE_SHARDS each).

    Several scanners (each Herdr copy, the CLI) can share one cache. Every file
    has a <file>.rev token replaced on each save; a save that finds a token other
    than the one it loaded merges the other writer's entries under the lock
    instead of overwriting them."""

    def __init__(self, name, keep_secs=0):
        self.dir = cache_directory()
        self.name = name
        self.generation = None
        self.keep = keep_secs
        self.old = {}
        self.cursors = {}
        self.cursors_dirty = False
        self.new = {}
        self.changed = set()          # keys put with new content this run
        self.revs = {}                # file name -> token loaded
        started = _stime.monotonic()
        try:
            with cache_handle(self.dir) as parent:
                _lock.flock(parent, _lock.LOCK_SH)
                self.generation = cache_read(parent, ".generation", 64)
                for fname in self._files():
                    self.revs[fname] = cache_read(parent, fname + ".rev", 64)
                    raw = cache_read(parent, fname, self._limit(fname))
                    oversized = bool(raw) and len(raw) > self._limit(fname)
                    parsed = self._parse(raw) if raw and not oversized else None
                    if fname == name and raw and parsed is None:
                        # A pre-shard (v3) single-file cache: replaced by the small
                        # cursor file on the next save; its logs are read again once.
                        self.cursors_dirty = True
                        continue
                    if oversized:
                        mark_partial("oversized log cache")
                    if parsed is None:
                        continue
                    if fname == name:
                        self.cursors = parsed[1]
                    else:
                        self.old.update(parsed[0])
        except FileNotFoundError:
            pass
        except (OSError, ValueError):
            mark_partial("unreadable log cache")
        # Writing back costs about as much as reading: keep that much of the
        # scan budget free (on top of what the load already used).
        SAVE_RESERVE[0] = min(SCAN_SECONDS / 2, 2 * (_stime.monotonic() - started))

    def _files(self):
        return [self.name] + [self._shard_file(i) for i in range(STATE_SHARDS)]

    def _shard_file(self, i):
        return "%s.s%x" % (self.name, i)

    def _limit(self, fname):
        return 1024 * 1024 if fname == self.name else MAX_STATE_BYTES // STATE_SHARDS

    @staticmethod
    def _shard_of(key):
        try:
            return int(key[0], 16) % STATE_SHARDS
        except (ValueError, IndexError, TypeError):
            return 0

    @staticmethod
    def _parse(raw):
        try:
            d = _sjson.loads(raw.decode("utf-8", "ignore"))
        except Exception:
            return None
        if not (isinstance(d, dict) and d.get("v") == STATE_VERSION):
            return None
        files = d.get("files") if isinstance(d.get("files"), dict) else {}
        cursors = d.get("cursors")
        cursors = {k: v for k, v in cursors.items() if isinstance(v, list) and v and all(type(i) is int and i >= 0 for i in v)} if isinstance(cursors, dict) else {}
        return files, cursors

    def set_cursor(self, key, cursor):
        if self.cursors.get(key) == cursor:
            return
        if cursor is None:
            self.cursors.pop(key, None)
        else:
            self.cursors[key] = cursor
        self.cursors_dirty = True

    def get(self, key):
        ent = self.old.get(_hashlib.sha256(key.encode("utf-8", "surrogateescape")).hexdigest())
        return ent if isinstance(ent, dict) else None

    def put(self, key, ent, changed):
        ent["seen"] = int(_stime.time())
        ent["source"] = key.split("|", 1)[0]
        h = _hashlib.sha256(key.encode("utf-8", "surrogateescape")).hexdigest()
        self.new[h] = ent
        if changed:
            self.changed.add(h)

    def _merge(self, shard, base, concurrent):
        """This run's entries for one shard, plus the unvisited ones worth keeping
        from base. With concurrent=True, base is another writer's newer save:
        any entry it added or changed is kept, since this run never saw it.
        Returns (entries, dirty)."""
        files = {k: e for k, e in self.new.items() if self._shard_of(k) == shard}
        dirty = concurrent or any(k in self.changed for k in files)
        now = _stime.time()
        for k, e in base.items():
            if k in files:
                continue
            if (concurrent and self.old.get(k) != e) or scan_incomplete[0] or (
                    self.keep and isinstance(e, dict) and now - (e.get("seen") or 0) < self.keep):
                files[k] = e
            else:
                dirty = True
        return files, dirty

    def _write(self, parent, fname, payload, entries=None):
        """Streams one cache file (entries newest first, bounded) and swaps it in."""
        limit = self._limit(fname)
        tmp, fd = cache_temp(parent)
        try:
            encoder = _sjson.JSONEncoder(separators=(",", ":"))
            with _sos.fdopen(fd, "w", encoding="ascii") as f:
                header = encoder.encode(payload)[:-1] + ',"files":{'
                remaining = limit - len(header) - 2
                f.write(header)
                comma = ""
                def _mt_key(pair):
                    v = pair[1].get("mt", 0) if isinstance(pair[1], dict) else 0
                    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else 0
                for key, entry in sorted((entries or {}).items(), key=_mt_key, reverse=True):
                    start = f.tell()
                    prefix = comma + encoder.encode(key) + ":"
                    size = len(prefix)
                    f.write(prefix)
                    for chunk in encoder.iterencode(entry):
                        size += len(chunk)
                        if size > remaining:
                            f.seek(start)
                            f.truncate()
                            mark_partial("log cache capacity")
                            break
                        f.write(chunk)
                    else:
                        remaining -= size
                        comma = ","
                f.write("}}")
            _sos.replace(tmp, fname, src_dir_fd=parent, dst_dir_fd=parent)
            tmp = None
            rtmp, rfd = cache_temp(parent)
            with _sos.fdopen(rfd, "wb") as rf:
                rf.write(_secrets.token_hex(16).encode("ascii"))
            _sos.replace(rtmp, fname + ".rev", src_dir_fd=parent, dst_dir_fd=parent)
        finally:
            if tmp is not None:
                _sos.unlink(tmp, dir_fd=parent)

    def save(self):
        by_shard = [dict() for _ in range(STATE_SHARDS)]
        for k, e in self.old.items():
            by_shard[self._shard_of(k)][k] = e
        plan = {}
        for i in range(STATE_SHARDS):
            entries, dirty = self._merge(i, by_shard[i], False)
            if dirty:
                plan[i] = entries
        if not plan and not self.cursors_dirty:
            return
        try:
            with cache_handle(self.dir, create=True) as parent:
                # One writer at a time; each file's revision check and write
                # happen under the same lock, so a concurrent save is merged.
                _lock.flock(parent, _lock.LOCK_EX)
                if cache_read(parent, ".generation", 64) != self.generation:
                    return
                for i in range(STATE_SHARDS):
                    fname = self._shard_file(i)
                    if cache_read(parent, fname + ".rev", 64) == self.revs.get(fname):
                        continue
                    if i not in plan:
                        continue  # only the other writer changed this shard: leave it
                    raw = cache_read(parent, fname, self._limit(fname))
                    parsed = self._parse(raw) if raw and len(raw) <= self._limit(fname) else None
                    if parsed is not None:
                        plan[i], _ = self._merge(i, parsed[0], True)
                for i, entries in plan.items():
                    self._write(parent, self._shard_file(i), {"v": STATE_VERSION}, entries)
                if self.cursors_dirty:
                    self._write(parent, self.name, {"v": STATE_VERSION, "cursors": self.cursors})
        except (OSError, ValueError, TypeError):
            mark_partial("unwritable log cache")

def _parse_line(line, handler, ctx, needles, as_json):
    try:
        if needles and not any(n in line for n in needles):
            return []
        s = line.decode("utf-8", "ignore")
        if as_json:
            d = _sjson.loads(s)
            if not isinstance(d, dict):
                return []
        else:
            d = s
        records = handler(d, ctx) or []
        for rec in records:
            if isinstance(rec[0], str):
                rec[0] = _hashlib.sha256(rec[0].encode("utf-8", "surrogatepass")).hexdigest()
        return records
    except Exception:
        return []

def scan_lines(state, key, path, st, handler, ctx0, needles=None, as_json=True, cutoff=None):
    """Records (lists, [key, ts, ...]) from every line of an append-only log.
    handler(record_or_line, ctx) returns a list of records and may update ctx,
    which is kept with the file's progress. Only complete lines are committed;
    a replaced, truncated or rewritten file is read again from the start."""
    ent = state.get(key)
    mt = _mtime_ns(st)
    if (_same_file(ent, st) and ent.get("off") == st.st_size and ent.get("mt") == mt
            and isinstance(ent.get("recs"), list)):
        if ent.get("skippedLine"):
            mark_partial("oversized JSONL record")
        recs = _keep(ent["recs"], cutoff)
        ent["recs"] = recs
        state.put(key, ent, False)
        return recs
    if scan_over():
        if ent is not None and isinstance(ent.get("recs"), list):
            state.put(key, ent, False)
            return _keep(ent["recs"], cutoff)
        return []
    f = open_regular(path)
    if f is None:
        return []
    tail = []
    skipping = False
    skipped_line = False
    with f:
        try:
            st = _sos.fstat(f.fileno())
            mt = _mtime_ns(st)
        except OSError:
            pass
        off, recs, ctx = 0, [], dict(ctx0)
        # Incremental reads assume an append-only log: resume only when the file
        # grew, or is unchanged. A same-size file with a new mtime was rewritten
        # in place (possibly in the middle, which the head/tail hash can't see),
        # so it is read again from the start.
        if (_same_file(ent, st) and isinstance(ent.get("off"), int) and 0 < ent["off"] <= st.st_size
                and (st.st_size > ent["off"] or ent.get("mt") == mt)
                and isinstance(ent.get("recs"), list) and isinstance(ent.get("ctx"), dict)
                and _head_hash(f, ent["off"]) == ent.get("h")):
            off, recs = ent["off"], _keep(ent["recs"], cutoff)
            ctx = dict(ctx0)
            ctx.update(ent["ctx"])
            skipping = ent.get("skipping", False)
            skipped_line = ent.get("skippedLine", False)
        f.seek(off)
        while not scan_over():
            line = f.readline(MAX_LINE_BYTES)
            if not line:
                break
            if skipping or (len(line) == MAX_LINE_BYTES and not line.endswith(b"\\n")):
                skipped_line = True
                skipping = not line.endswith(b"\\n")
                off = f.tell()
                SCAN_BYTES[0] -= len(line)
                continue
            if not line.endswith(b"\\n"):
                # Unterminated last line: count it now, commit it once it is complete.
                tail = _parse_line(line, handler, dict(ctx), needles, as_json)
                break
            off = f.tell()
            SCAN_BYTES[0] -= len(line)
            recs.extend(_parse_line(line, handler, ctx, needles, as_json))
        h = _head_hash(f, off) if off else ""
    if skipped_line:
        mark_partial("oversized JSONL record")
    recs = _keep(recs, cutoff)
    state.put(key, {"dev": st.st_dev, "ino": st.st_ino, "off": off, "mt": mt, "h": h, "ctx": ctx, "recs": recs, "skipping": skipping, "skippedLine": skipped_line}, True)
    return recs + _keep(tail, cutoff)

def scan_json(state, key, path, st, handler, cutoff=None):
    """Records from a whole-file JSON log, reparsed only when the file changed."""
    ent = state.get(key)
    mt = _mtime_ns(st)
    if (_same_file(ent, st) and ent.get("off") == st.st_size and ent.get("mt") == mt
            and isinstance(ent.get("recs"), list)):
        recs = _keep(ent["recs"], cutoff)
        ent["recs"] = recs
        state.put(key, ent, False)
        return recs
    if st.st_size > MAX_JSON_BYTES:
        mark_partial("oversized JSON log")
        return []
    if scan_over():
        if ent is not None:
            state.put(key, ent, False)
            return _keep(ent.get("recs") or [], cutoff) if isinstance(ent.get("recs"), list) else []
        return []
    data = read_json_file(path)
    recs = []
    if data is not None:
        try:
            recs = handler(data) or []
        except Exception:
            recs = []
    recs = _keep(recs, cutoff)
    state.put(key, {"dev": st.st_dev, "ino": st.st_ino, "off": st.st_size, "mt": mt, "recs": recs}, True)
    return recs
`;

export const LOCAL_TOKENS_SCRIPT = `
import datetime, json, os, sys, time

${PRICING_PY}
${SCAN_PY}
if len(sys.argv) > 1:
    try:
        LIVE_PRICES.update(json.loads(sys.argv[1]).get("prices") or {})
    except Exception:
        pass
now_ts = time.time()
local_now = datetime.datetime.now()
today_dt = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
today_start = today_dt.timestamp()
week_start = now_ts - 7 * 86400
month_start = local_now.replace(day=1, hour=0, minute=0, second=0, microsecond=0).timestamp()
day30_start = (today_dt - datetime.timedelta(days=29)).timestamp()
earliest_cutoff = min(week_start, month_start, day30_start)

def new_bucket():
    return {"input": 0, "cacheRead": 0, "cacheWrite": 0, "output": 0, "costUsd": 0.0, "cacheSavedUsd": 0.0, "turns": 0}

def add_to(b, inp, cr, cw, out, cost, cache_saved=0.0):
    b["input"] += inp
    b["cacheRead"] += cr
    b["cacheWrite"] += cw
    b["output"] += out
    b["costUsd"] += cost
    b["cacheSavedUsd"] += cache_saved
    b["turns"] += 1

providers_out = {
    "claude": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
    "codex": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
    "antigravity": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
    "gemini": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
    "pi": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
    "opencode": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
    "omp": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
    "hermes": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
    "aider": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
    "kiro": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
    "cline": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
    "amp": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
    "droid": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
    "goose": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
    "qwen": {"today": new_bucket(), "week": new_bucket(), "month": new_bucket()},
}
daily_keys = [(today_dt - datetime.timedelta(days=i)).strftime("%Y-%m-%d") for i in range(29, -1, -1)]
daily_map = {k: {"date": k, "costUsd": 0.0, "tokens": 0, "turns": 0} for k in daily_keys}
projects = {}
models_week = {}

home = os.path.expanduser("~")
claude_dir = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.join(home, ".claude")
codex_dir = os.environ.get("CODEX_HOME") or os.path.join(home, ".codex")
agy_brain = os.path.join(home, ".gemini", "antigravity-cli", "brain")

def clean_project(cwd, fallback_slug=""):
    c = (cwd if isinstance(cwd, str) else "").rstrip("/")
    if c:
        if c == home or c == "~":
            return "~"
        return os.path.basename(c) or "~"
    home_slug = home.replace("/", "-")
    if fallback_slug == home_slug:
        return "~"
    if fallback_slug.startswith(home_slug + "-"):
        return fallback_slug[len(home_slug) + 1:].split("-")[-1] or "~"
    return fallback_slug.split("-")[-1] or "session"

def record_turn(prov_id, ts, model, inp, cr, cw, out, proj):
    tok = inp + cr + cw + out
    if ts < earliest_cutoff or tok <= 0:
        return
    if str(model or "").startswith("<"):
        return
    cost = calc_cost(model, inp, cr, cw, out, ts)
    cache_saved = calc_cache_saved(model, inp, cr, cw, ts)
    if ts >= day30_start:
        dkey = datetime.datetime.fromtimestamp(ts).strftime("%Y-%m-%d")
        drec = daily_map.get(dkey)
        if drec is not None:
            drec["costUsd"] += cost
            drec["tokens"] += tok
            drec["turns"] += 1
    if ts >= month_start:
        add_to(providers_out[prov_id]["month"], inp, cr, cw, out, cost, cache_saved)
    if ts >= week_start:
        add_to(providers_out[prov_id]["week"], inp, cr, cw, out, cost, cache_saved)
        mlabel = short_model(model)
        mrec = models_week.setdefault(mlabel, {"model": mlabel, "provider": prov_id, "costUsd": 0.0, "tokens": 0})
        mrec["costUsd"] += cost
        mrec["tokens"] += tok
        prec = projects.setdefault(proj, {
            "name": proj,
            "todayUsd": 0.0, "todayTokens": 0, "todayIn": 0, "todayCr": 0,
            "weekUsd": 0.0, "weekTokens": 0,
        })
        prec["weekUsd"] += cost
        prec["weekTokens"] += tok
    if ts >= today_start:
        add_to(providers_out[prov_id]["today"], inp, cr, cw, out, cost, cache_saved)
        prec = projects.setdefault(proj, {
            "name": proj,
            "todayUsd": 0.0, "todayTokens": 0, "todayIn": 0, "todayCr": 0,
            "weekUsd": 0.0, "weekTokens": 0,
        })
        prec["todayUsd"] += cost
        prec["todayTokens"] += tok
        prec["todayIn"] += inp + cr + cw
        prec["todayCr"] += cr

# Every source below is read through find_files (regular files under its root,
# no symlinks followed) and scan_lines/scan_json (one bad record is skipped, not
# fatal; progress is kept so an unchanged log isn't parsed again). A record is
# [dedupe key or None, ts, model, input, cache_read, cache_write, output, project].
state = ScanState("local-tokens-v1.json")
discovery_state = state
collected = []

def fresh(st):
    return st.st_mtime >= earliest_cutoff - 3600

def turn(key, ts, model, inp, cr, cw, out, proj):
    if ts < earliest_cutoff:
        return []
    return [[key, ts, clean_model_name(model), inp, cr, cw, out, proj]]

def take(prov_id, recs):
    for r in recs:
        collected.append((prov_id, r))

def lines_of(prov_id, path, st, handler, ctx0, needles):
    take(prov_id, scan_lines(state, prov_id + "|" + path, path, st, handler, ctx0, needles, cutoff=earliest_cutoff))

def json_of(prov_id, path, st, handler):
    take(prov_id, scan_json(state, prov_id + "|" + path, path, st, handler, cutoff=earliest_cutoff))

# 1. Claude Code local JSONL logs (deduplicated by message.id)
def h_claude(d, path, slug):
    msg = obj(d.get("message"))
    usage = msg.get("usage")
    if not isinstance(usage, dict):
        return []
    ts = parse_ts(d.get("timestamp"))
    mid = text(msg.get("id")) or text(d.get("uuid")) or "%s:%s" % (path, ts)
    return turn(
        mid, ts, text(msg.get("model")) or "claude",
        num(usage.get("input_tokens")),
        num(usage.get("cache_read_input_tokens")),
        num(usage.get("cache_creation_input_tokens")),
        num(usage.get("output_tokens")),
        clean_project(text(d.get("cwd")), slug),
    )

claude_projects = os.path.join(os.path.abspath(claude_dir), "projects")
for pattern in ("projects/*/*.jsonl", "projects/*/*/subagents/*.jsonl"):
    for path, st in find_files(claude_dir, pattern):
        if fresh(st):
            slug = os.path.relpath(path, claude_projects).split(os.sep)[0]
            lines_of("claude", path, st, lambda d, ctx, p=path, s=slug: h_claude(d, p, s), {}, [b'"usage"'])

# 2. Codex local JSONL session logs
def h_codex(d, ctx):
    payload = d.get("payload")
    if not isinstance(payload, dict):
        return []
    if d.get("type") == "session_meta" and payload.get("cwd"):
        ctx["proj"] = clean_project(text(payload.get("cwd")), "codex")
    elif d.get("type") == "turn_context" and payload.get("model"):
        ctx["model"] = text(payload.get("model")) or ctx["model"]
    elif payload.get("type") == "token_count":
        info = payload.get("info")
        if not isinstance(info, dict):
            return []
        tot_n = num(obj(info.get("total_token_usage")).get("total_tokens"))
        if tot_n <= 0 or tot_n == ctx["last"]:
            return []
        ctx["last"] = tot_n
        ts = parse_ts(d.get("timestamp"))
        last_u = obj(info.get("last_token_usage"))
        total_in = num(last_u.get("input_tokens"))
        cr = num(last_u.get("cached_input_tokens"))
        cw = num(last_u.get("cache_write_input_tokens"))
        return turn(None, ts, ctx["model"], max(0, total_in - cr), cr, cw, num(last_u.get("output_tokens")), ctx["proj"])
    return []

for path, st in find_files(codex_dir, "sessions/*/*/*/*.jsonl"):
    if fresh(st):
        lines_of("codex", path, st, h_codex, {"proj": "codex", "model": "codex", "last": -1},
                 [b"token_count", b"session_meta", b"turn_context"])

# 3. Antigravity local transcript.jsonl logs (numeric token fields only)
def h_agy(d, ctx):
    if d.get("type") != "PLANNER_RESPONSE":
        return []
    inp = num(d.get("input_tokens"))
    cr = num(d.get("cache_read_tokens"))
    out = num(d.get("output_tokens"))
    if inp + cr + out <= 0:
        return []
    return turn(None, parse_ts(d.get("created_at")), text(d.get("model")) or "gemini", inp, cr, 0, out, "antigravity")

for path, st in find_files(agy_brain, "*/.system_generated/logs/transcript.jsonl"):
    if fresh(st):
        lines_of("antigravity", path, st, h_agy, {}, [b'"input_tokens"'])

# 4. Gemini CLI and 15. Qwen Code local session JSON logs (~/.<tool>/tmp/*/chats/session-*.json)
def h_gemini_like(data, name):
    if not isinstance(data, dict):
        return []
    proj = clean_project(text(data.get("cwd")) or text(data.get("projectRoot")), name)

    def one(msg):
        if not isinstance(msg, dict):
            return []
        tok = msg.get("tokens")
        if not isinstance(tok, dict):
            return []
        ts = parse_ts(msg.get("timestamp") or data.get("lastUpdated") or data.get("startTime"))
        cr = num(tok.get("cached"))
        inp = max(0, num(tok.get("input")) - cr)
        out = num(tok.get("output")) + num(tok.get("thoughts"))
        if inp + cr + out <= 0:
            return []
        model = text(msg.get("model")) or text(data.get("model")) or name
        return turn(None, ts, model, inp, cr, 0, out, proj)

    return each(data.get("messages"), one)

for path, st in find_files(os.path.join(home, ".gemini", "tmp"), "*/chats/session-*.json"):
    if fresh(st):
        json_of("gemini", path, st, lambda data: h_gemini_like(data, "gemini"))

# 5. Pi coding agent and 7. OMP (Oh-My-Pi) local JSONL logs (~/.<tool>/agent/sessions/**/*.jsonl)
def h_pi_like(d, ctx, name):
    if d.get("type") == "session" and d.get("cwd"):
        ctx["proj"] = clean_project(text(d.get("cwd")), name)
        return []
    msg = d.get("message")
    if not isinstance(msg, dict) or msg.get("role") != "assistant":
        return []
    u = msg.get("usage")
    if not isinstance(u, dict):
        return []
    inp = num(u.get("input") or u.get("input_tokens"))
    cr = num(u.get("cacheRead") or u.get("cache_read_input_tokens"))
    cw = num(u.get("cacheWrite") or u.get("cache_creation_input_tokens"))
    out = num(u.get("output") or u.get("output_tokens"))
    if inp + cr + cw + out <= 0:
        return []
    ts = parse_ts(d.get("timestamp") or msg.get("timestamp"))
    return turn(None, ts, text(msg.get("model")) or name, inp, cr, cw, out, ctx["proj"])

for name in ("pi", "omp"):
    for path, st in find_files(os.path.join(home, "." + name, "agent", "sessions"), "**/*.jsonl"):
        if fresh(st):
            proj0 = clean_project("", os.path.basename(os.path.dirname(path)))
            lines_of(name, path, st, lambda d, ctx, n=name: h_pi_like(d, ctx, n), {"proj": proj0},
                     [b'"usage"', b'"cwd"'])

# 6. OpenCode cloud-model local message logs (~/.local/share/opencode/storage/message/**/*.json)
def h_opencode(d, mtime):
    if not isinstance(d, dict):
        return []
    prov = (text(d.get("providerID")) or text(d.get("provider"))).lower()
    if prov in ("ollama", "lmstudio", "local", "llamacpp", "vllm"):
        return []
    tok = d.get("tokens")
    if not isinstance(tok, dict):
        return []
    ts = parse_ts(obj(d.get("time")).get("created") or d.get("createdAt")) or mtime
    cache = obj(tok.get("cache"))
    inp = num(tok.get("input"))
    cr = num(cache.get("read") or tok.get("cacheRead"))
    cw = num(cache.get("write") or tok.get("cacheWrite"))
    out = num(tok.get("output")) + num(tok.get("reasoning"))
    if inp + cr + cw + out <= 0:
        return []
    model = text(d.get("modelID")) or text(d.get("model")) or "opencode"
    proj = clean_project(text(obj(d.get("path")).get("root")), "opencode")
    return turn(None, ts, model, inp, cr, cw, out, proj)

for path, st in find_files(os.path.join(home, ".local", "share", "opencode", "storage", "message"), "**/*.json"):
    if fresh(st):
        json_of("opencode", path, st, lambda d, m=st.st_mtime: h_opencode(d, m))

# 8. Hermes local JSONL session/usage logs (~/.hermes/sessions/**/*.jsonl, ~/.hermes/logs/**/*.jsonl)
def h_hermes(d, ctx, mtime):
    if d.get("cwd"):
        ctx["proj"] = clean_project(text(d.get("cwd")), "hermes")
    msg = obj(d.get("message"))
    u = d.get("usage")
    if not isinstance(u, dict):
        u = msg.get("usage")
    if not isinstance(u, dict):
        return []
    ts = parse_ts(d.get("timestamp") or d.get("created_at") or d.get("ts")) or mtime
    model = text(d.get("model")) or text(msg.get("model")) or "hermes"
    cr = num(u.get("cache_read_input_tokens") or u.get("cached_tokens") or u.get("cacheRead"))
    cw = num(u.get("cache_creation_input_tokens") or u.get("cacheWrite"))
    raw_in = num(u.get("input_tokens") or u.get("prompt_tokens") or u.get("input"))
    inp = max(0, raw_in - cr) if u.get("prompt_tokens") and cr else raw_in
    out = num(u.get("output_tokens") or u.get("completion_tokens") or u.get("output"))
    if inp + cr + cw + out <= 0:
        return []
    return turn(None, ts, model, inp, cr, cw, out, ctx["proj"])

for h_sub in ("sessions", "logs"):
    for path, st in find_files(os.path.join(home, ".hermes", h_sub), "**/*.jsonl"):
        if fresh(st):
            proj0 = clean_project("", os.path.basename(os.path.dirname(path)))
            lines_of("hermes", path, st, lambda d, ctx, m=st.st_mtime: h_hermes(d, ctx, m), {"proj": proj0},
                     [b"tokens", b'"usage"', b'"cwd"'])

# 9. Aider local analytics JSONL (~/.aider.analytics.jsonl or ~/.aider/analytics.jsonl)
def h_aider(d, ctx):
    props = d.get("properties") if isinstance(d.get("properties"), dict) else d
    ts = parse_ts(d.get("time") or d.get("timestamp"))
    model = text(props.get("main_model")) or text(props.get("model")) or "aider"
    inp = num(props.get("prompt_tokens") or props.get("input_tokens"))
    cr = num(props.get("cache_read_tokens"))
    cw = num(props.get("cache_write_tokens"))
    out = num(props.get("completion_tokens") or props.get("output_tokens"))
    if inp + cr + cw + out <= 0:
        return []
    return turn(None, ts, model, inp, cr, cw, out, "aider")

for a_path in (os.path.join(home, ".aider.analytics.jsonl"), os.path.join(home, ".aider", "analytics.jsonl")):
    st = regular_stat(a_path)
    if st is not None and fresh(st):
        lines_of("aider", a_path, st, h_aider, {}, [b"tokens"])

# 10. Kiro local session JSON/JSONL logs (~/.kiro/sessions/**/*.{json,jsonl})
def kiro_item(item, proj, mtime):
    if not isinstance(item, dict):
        return []
    u = item.get("usage") or item.get("tokens")
    if not isinstance(u, dict):
        return []
    ts = parse_ts(item.get("timestamp") or item.get("createdAt")) or mtime
    inp = num(u.get("input_tokens") or u.get("input") or u.get("prompt_tokens"))
    cr = num(u.get("cache_read_input_tokens") or u.get("cached") or u.get("cacheRead"))
    cw = num(u.get("cache_creation_input_tokens") or u.get("cacheWrite"))
    out = num(u.get("output_tokens") or u.get("output") or u.get("completion_tokens"))
    if inp + cr + cw + out <= 0:
        return []
    return turn(None, ts, text(item.get("model")) or "kiro", inp, cr, cw, out, proj)

def h_kiro_json(data, proj, mtime):
    if isinstance(data, dict):
        proj = clean_project(text(data.get("cwd")) or text(data.get("workspace")), "kiro")
        items = data.get("messages") or data.get("turns") or [data]
    elif isinstance(data, list):
        items = data
    else:
        return []
    return each(items, lambda it: kiro_item(it, proj, mtime))

kiro_sessions = os.path.join(home, ".kiro", "sessions")
for pattern in ("**/*.json", "**/*.jsonl"):
    for path, st in find_files(kiro_sessions, pattern):
        if not fresh(st):
            continue
        proj0 = clean_project("", os.path.basename(os.path.dirname(path)))
        if pattern == "**/*.json":
            json_of("kiro", path, st, lambda data, p=proj0, m=st.st_mtime: h_kiro_json(data, p, m))
        else:
            lines_of("kiro", path, st, lambda d, ctx, m=st.st_mtime: kiro_item(d, ctx["proj"], m), {"proj": proj0},
                     [b"token", b'"usage"'])

# 11. Cline & Roo Code local task usage logs (VS Code / Cursor globalStorage)
def cline_item(item, mtime):
    if not isinstance(item, dict) or item.get("say") != "api_req_started":
        return []
    ts = parse_ts(item.get("ts")) or mtime
    if ts < earliest_cutoff:
        return []
    txt = item.get("text")
    if not isinstance(txt, str) or '"tokensIn"' not in txt or len(txt) > 1000000:
        return []
    meta = json.loads(txt)
    if not isinstance(meta, dict):
        return []
    inp = num(meta.get("tokensIn"))
    out = num(meta.get("tokensOut"))
    cr = num(meta.get("cacheReads"))
    cw = num(meta.get("cacheWrites"))
    if inp + cr + cw + out <= 0:
        return []
    model = text(meta.get("model")) or text(meta.get("apiModelId")) or "cline"
    return turn(None, ts, model, inp, cr, cw, out, "cline")

cline_bases = [
    os.path.join(home, "Library", "Application Support", "Code", "User", "globalStorage"),
    os.path.join(home, "Library", "Application Support", "Cursor", "User", "globalStorage"),
    os.path.join(home, ".config", "Code", "User", "globalStorage"),
    os.path.join(home, ".config", "Cursor", "User", "globalStorage"),
]
for base in cline_bases:
    for ext_id in ("saoudrizwan.claude-dev", "rooveterinaryinc.roo-cline"):
        for path, st in find_files(base, ext_id + "/tasks/*/ui_messages.json"):
            if fresh(st):
                json_of("cline", path, st, lambda items, m=st.st_mtime: each(items, lambda it: cline_item(it, m)))

# 12. Amp local thread/session logs (~/.local/share/amp/threads/*.json, ~/.amp/sessions/**/*.jsonl)
def amp_item(item, proj, mtime):
    if not isinstance(item, dict):
        return []
    msg = obj(item.get("message"))
    u = item.get("usage")
    if not isinstance(u, dict):
        u = msg.get("usage")
    if not isinstance(u, dict):
        return []
    ts = parse_ts(item.get("timestamp") or item.get("createdAt")) or mtime
    model = text(item.get("model")) or text(msg.get("model")) or "amp"
    inp = num(u.get("input_tokens") or u.get("inputTokens") or u.get("input"))
    cr = num(u.get("cache_read_input_tokens") or u.get("cacheReadInputTokens") or u.get("cacheRead"))
    cw = num(u.get("cache_creation_input_tokens") or u.get("cacheCreationInputTokens") or u.get("cacheWrite"))
    out = num(u.get("output_tokens") or u.get("outputTokens") or u.get("output"))
    if inp + cr + cw + out <= 0:
        return []
    return turn(None, ts, model, inp, cr, cw, out, proj)

def h_amp_json(data, mtime):
    if not isinstance(data, dict):
        return []
    proj = clean_project(text(data.get("cwd")), "amp")
    return each(data.get("messages"), lambda it: amp_item(it, proj, mtime))

for path, st in find_files(os.path.join(home, ".local", "share", "amp", "threads"), "**/*.json"):
    if fresh(st):
        json_of("amp", path, st, lambda data, m=st.st_mtime: h_amp_json(data, m))
for path, st in find_files(os.path.join(home, ".amp", "sessions"), "**/*.jsonl"):
    if fresh(st):
        lines_of("amp", path, st, lambda d, ctx, m=st.st_mtime: amp_item(d, "amp", m), {}, [b'"usage"', b"tokens"])

# 13. Factory Droid local JSONL sessions (~/.factory/sessions/**/*.jsonl)
def h_droid(d, ctx, mtime):
    if d.get("cwd"):
        ctx["proj"] = clean_project(text(d.get("cwd")), "droid")
    msg = obj(d.get("message"))
    u = d.get("usage") or msg.get("usage")
    if not isinstance(u, dict):
        return []
    ts = parse_ts(d.get("timestamp") or d.get("created_at")) or mtime
    model = text(d.get("model")) or text(msg.get("model")) or "droid"
    inp = num(u.get("input_tokens") or u.get("prompt_tokens") or u.get("input"))
    cr = num(u.get("cache_read_input_tokens") or u.get("cached_tokens") or u.get("cacheRead"))
    cw = num(u.get("cache_creation_input_tokens") or u.get("cacheWrite"))
    out = num(u.get("output_tokens") or u.get("completion_tokens") or u.get("output"))
    if inp + cr + cw + out <= 0:
        return []
    return turn(None, ts, model, inp, cr, cw, out, ctx["proj"])

for path, st in find_files(os.path.join(home, ".factory", "sessions"), "**/*.jsonl"):
    if fresh(st):
        lines_of("droid", path, st, lambda d, ctx, m=st.st_mtime: h_droid(d, ctx, m), {"proj": "droid"},
                 [b'"usage"', b"tokens", b'"cwd"'])

# 14. Goose local JSONL sessions (~/.local/share/goose/sessions, ~/.config/goose/sessions)
def h_goose(d, ctx, mtime):
    if d.get("working_dir"):
        ctx["proj"] = clean_project(text(d.get("working_dir")), "goose")
    u = d.get("usage") or obj(d.get("metadata")).get("usage")
    if not isinstance(u, dict):
        return []
    ts = parse_ts(d.get("created") or d.get("timestamp")) or mtime
    inp = num(u.get("input_tokens") or u.get("prompt_tokens"))
    cr = num(u.get("cache_read_input_tokens") or u.get("cached_tokens"))
    cw = num(u.get("cache_creation_input_tokens"))
    out = num(u.get("output_tokens") or u.get("completion_tokens"))
    if inp + cr + cw + out <= 0:
        return []
    return turn(None, ts, text(d.get("model")) or "goose", inp, cr, cw, out, ctx["proj"])

for goose_dir in (
    os.path.join(home, ".local", "share", "goose", "sessions"),
    os.path.join(home, ".config", "goose", "sessions"),
):
    for path, st in find_files(goose_dir, "**/*.jsonl"):
        if fresh(st):
            lines_of("goose", path, st, lambda d, ctx, m=st.st_mtime: h_goose(d, ctx, m), {"proj": "goose"},
                     [b"token", b'"usage"', b'"working_dir"'])

# 15. Qwen Code (same layout as Gemini CLI)
for path, st in find_files(os.path.join(home, ".qwen", "tmp"), "*/chats/session-*.json"):
    if fresh(st):
        json_of("qwen", path, st, lambda data: h_gemini_like(data, "qwen"))

state.save()

def _valid_token_rec(r):
    if not isinstance(r, list) or len(r) != 8:
        return False
    return (
        isinstance(r[1], (int, float)) and not isinstance(r[1], bool)
        and isinstance(r[2], str)
        and all(isinstance(r[i], int) and not isinstance(r[i], bool) for i in (3, 4, 5, 6))
        and isinstance(r[7], str)
    )

if scan_incomplete[0]:
    for key, entry in state.old.items():
        if key not in state.new and isinstance(entry, dict) and entry.get("source") in providers_out:
            for rec in _keep(entry.get("recs") or [], earliest_cutoff):
                if _valid_token_rec(rec):
                    collected.append((entry["source"], rec))

claude_seen = {}
for prov_id, r in collected:
    if prov_id == "claude" and _valid_token_rec(r):
        claude_seen[r[0]] = r
for r in claude_seen.values():
    record_turn("claude", *r[1:])
for prov_id, r in collected:
    if prov_id != "claude" and _valid_token_rec(r):
        record_turn(prov_id, *r[1:])

def finalize_bucket(b):
    total_tok = b["input"] + b["cacheRead"] + b["cacheWrite"] + b["output"]
    in_total = b["input"] + b["cacheRead"] + b["cacheWrite"]
    cache_pct = round((b["cacheRead"] / in_total) * 100) if in_total > 0 else 0
    return {
        "tokens": total_tok,
        "input": b["input"],
        "cacheRead": b["cacheRead"],
        "cacheWrite": b["cacheWrite"],
        "output": b["output"],
        "cacheHitPct": cache_pct,
        "costUsd": round(b["costUsd"], 2),
        "cacheSavedUsd": round(b["cacheSavedUsd"], 2),
        "turns": b["turns"],
    }

total_today = new_bucket()
total_week = new_bucket()
total_month = new_bucket()
out_prov = {}
for k, v in providers_out.items():
    for field in ("input", "cacheRead", "cacheWrite", "output", "costUsd", "cacheSavedUsd", "turns"):
        total_today[field] += v["today"][field]
        total_week[field] += v["week"][field]
        total_month[field] += v["month"][field]
    out_prov[k] = {
        "today": finalize_bucket(v["today"]),
        "week": finalize_bucket(v["week"]),
        "month": finalize_bucket(v["month"]),
    }

by_project = {}
for p in projects.values():
    pkey = p["name"].lower()
    prev = by_project.get(pkey)
    if prev is None:
        by_project[pkey] = {
            "name": p["name"],
            "todayUsd": p["todayUsd"],
            "todayTokens": p["todayTokens"],
            "todayIn": p["todayIn"],
            "todayCr": p["todayCr"],
            "weekUsd": p["weekUsd"],
            "weekTokens": p["weekTokens"],
        }
    else:
        prev["todayUsd"] += p["todayUsd"]
        prev["todayTokens"] += p["todayTokens"]
        prev["todayIn"] += p["todayIn"]
        prev["todayCr"] += p["todayCr"]
        prev["weekUsd"] += p["weekUsd"]
        prev["weekTokens"] += p["weekTokens"]

for pkey, agg in list(by_project.items()):
    by_project[pkey] = {
        "name": agg["name"],
        "todayUsd": round(agg["todayUsd"], 2),
        "todayTokens": agg["todayTokens"],
        "todayCachePct": round((agg["todayCr"] / agg["todayIn"]) * 100) if agg["todayIn"] > 0 else 0,
        "costUsd": round(agg["weekUsd"], 2),
        "tokens": agg["weekTokens"],
    }
clean_projects = sorted(by_project.values(), key=lambda x: x["costUsd"], reverse=True)[:5]

top_models = sorted(models_week.values(), key=lambda x: x["costUsd"], reverse=True)[:4]
for tm in top_models:
    tm["costUsd"] = round(tm["costUsd"], 2)

daily_out = [
    {
        "date": daily_map[k]["date"],
        "costUsd": round(daily_map[k]["costUsd"], 2),
        "tokens": daily_map[k]["tokens"],
        "turns": daily_map[k]["turns"],
    }
    for k in daily_keys
]

print(json.dumps({
    "ok": True,
    "today": finalize_bucket(total_today),
    "week": finalize_bucket(total_week),
    "month": finalize_bucket(total_month),
    "byProvider": out_prov,
    "topProjects": clean_projects,
    "byProject": by_project,
    "topModels": top_models,
    "daily": daily_out,
    "partial": scan_partial[0],
    "partialReasons": sorted(partial_reasons),
}))
`;

export async function fetchLocalTokens({ exec, machine, prices = null }) {
  const res = await runPython(exec, machine, LOCAL_TOKENS_SCRIPT, [JSON.stringify({ prices: prices || {} })], 20000);
  if (res.code !== 0) {
    throw helperExitError(res, "Local tokens");
  }
  const payload = parseJsonPayload(res.stdout, "local tokens");
  return {
    machine: machine || null,
    fetchedAt: Date.now(),
    today: payload.today,
    week: payload.week,
    month: payload.month,
    byProvider: payload.byProvider || {},
    topProjects: Array.isArray(payload.topProjects) ? payload.topProjects : [],
    byProject: payload.byProject || {},
    topModels: Array.isArray(payload.topModels) ? payload.topModels : [],
    daily: Array.isArray(payload.daily) ? payload.daily : [],
    // true while a large backlog is still being read over several runs
    partial: payload.partial === true,
    partialReasons: Array.isArray(payload.partialReasons) ? payload.partialReasons : [],
  };
}

/** Removes just the monitor's progress files on the machine the user selected. */
export async function clearLogProgress({ exec, machine }) {
  const result = await runPython(exec, machine, `${LOG_CACHE_IO_PY}
with cache_handle(cache_directory(), create=True) as parent:
    _lock.flock(parent, _lock.LOCK_EX)
    tmp, fd = cache_temp(parent)
    try:
        with _sos.fdopen(fd, "wb") as f:
            f.write(_secrets.token_hex(16).encode("ascii"))
        _sos.replace(tmp, ".generation", src_dir_fd=parent, dst_dir_fd=parent)
        tmp = None
    finally:
        if tmp is not None:
            _sos.unlink(tmp, dir_fd=parent)
    bases = ("local-tokens-v1.json", "agent-spend-v1.json", "local-llm-v1.json")
    names = [b + sfx for b in bases for sfx in [""] + [".s%x" % i for i in range(16)]]
    for name in names + [n + ".rev" for n in names]:
        try:
            _sos.unlink(name, dir_fd=parent)
        except FileNotFoundError:
            pass
`, [], 5000);
  if (result.code !== 0) throw helperExitError(result, "Log cache cleanup");
}
