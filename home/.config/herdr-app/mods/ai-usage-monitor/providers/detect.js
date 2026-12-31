// First-run provider detection: which AI tools and API keys exist on a machine.
// Only checks that programs, files, folders and environment variables exist;
// it never reads a key or file's contents and makes no network requests.
import { parseJsonPayload, runPython } from "./runtime.js";

/** Per provider: any program on PATH, any existing path, or any set env var counts. */
export const DETECT_SIGNALS = {
  antigravity: { bins: ["agy"], paths: ["~/.gemini/antigravity-cli"] },
  claude: { bins: ["claude"], paths: ["~/.claude/projects", "~/.claude/.credentials.json"], env: ["CLAUDE_CONFIG_DIR"] },
  grok: { bins: ["grok"], paths: ["~/.grok"] },
  codex: { bins: ["codex"], paths: ["~/.codex/auth.json"], env: ["CODEX_HOME"] },
  copilot: { paths: ["~/.config/github-copilot/apps.json", "~/.config/github-copilot/hosts.json"] },
  cursor: {
    bins: ["cursor"],
    paths: [
      "~/Library/Application Support/Cursor/User/globalStorage/state.vscdb",
      "~/.config/Cursor/User/globalStorage/state.vscdb",
    ],
  },
  opencode: {
    bins: ["opencode"],
    paths: ["~/.local/share/opencode/opencode.db", "~/.local/share/opencode/auth.json"],
    env: ["OPENCODE_API_KEY"],
  },
  openrouter: { env: ["OPENROUTER_API_KEY"], paths: ["~/.openrouter"] },
  deepseek: { env: ["DEEPSEEK_API_KEY"], paths: ["~/.deepseek"] },
  kimi: { env: ["MOONSHOT_API_KEY", "KIMI_API_KEY"], paths: ["~/.moonshot"] },
  zai: { env: ["ZAI_API_KEY", "ZHIPU_API_KEY"], paths: ["~/.zai"] },
  minimax: { env: ["MINIMAX_API_KEY"], paths: ["~/.minimax"] },
  "vercel-gateway": { env: ["AI_GATEWAY_API_KEY"], paths: ["~/.vercel-ai"] },
  "openai-api": { env: ["OPENAI_ADMIN_KEY"], paths: ["~/.openai/admin_key"] },
  ollama: { bins: ["ollama"], paths: ["~/.ollama"], env: ["OLLAMA_HOST"] },
  lmstudio: {
    bins: ["lms"],
    paths: ["~/.lmstudio", "~/.cache/lm-studio", "/Applications/LM Studio.app"],
    env: ["LMSTUDIO_HOST"],
  },
};

// Programs are looked up the way a terminal finds them: the PATH of the
// person's login shell (where npm, nvm, bun, mise and the like add their
// folders), plus common install folders, not just the bare PATH Herdr gives us.
const DETECT_SCRIPT = `
import glob, json, os, re, shutil, subprocess, sys
signals = json.loads(sys.argv[1])
home = os.path.expanduser("~")

def login_shell_path():
    shell = os.environ.get("SHELL") or "/bin/sh"
    try:
        out = subprocess.run([shell, "-lic", 'printf "__PATH__%s__PATH__" "$PATH"'],
                             capture_output=True, text=True, timeout=8, stdin=subprocess.DEVNULL).stdout
        m = re.search(r"__PATH__(.*?)__PATH__", out, re.S)
        return m.group(1) if m else ""
    except Exception:
        return ""

extra = [os.path.join(home, p) for p in (".local/bin", ".bun/bin", ".npm-global/bin", ".volta/bin",
         ".cargo/bin", ".asdf/shims", ".local/share/mise/shims", ".yarn/bin", "Library/pnpm", ".deno/bin")]
extra += sorted(glob.glob(os.path.join(home, ".nvm/versions/node/*/bin")), reverse=True)
extra += ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
search = os.pathsep.join([login_shell_path(), os.environ.get("PATH", "")] + extra)
found = []
for pid, s in signals.items():
    hit = any(shutil.which(b, path=search) for b in s.get("bins", []))
    hit = hit or any(os.path.exists(os.path.expanduser(p)) for p in s.get("paths", []))
    hit = hit or any((os.environ.get(e) or "").strip() for e in s.get("env", []))
    if hit:
        found.append(pid)
print(json.dumps({"ok": True, "found": found}))
`;

/** Provider ids whose program is among Herdr's installed agents (`knownAgents`). */
export function providersFromAgents(agents, providerIds) {
  const installed = new Set();
  for (const a of agents || []) {
    if (!a?.installed || !Array.isArray(a.run) || !a.run[0]) continue;
    installed.add(String(a.run[0]).split("/").pop());
  }
  return providerIds.filter((id) => (DETECT_SIGNALS[id]?.bins || []).some((b) => installed.has(b)));
}

/**
 * Runs the probe on `machine` (null = this computer) and merges Herdr's own
 * installed-agent check, which asks the same shell agents start in.
 * Resolves { ok, found, error }; ok when either source answered.
 */
export async function detectProviders(exec, machine, providerIds, knownAgents = null) {
  const signals = {};
  for (const id of providerIds) if (DETECT_SIGNALS[id]) signals[id] = DETECT_SIGNALS[id];
  const ids = Object.keys(signals);
  const [probe, agents] = await Promise.all([
    (async () => {
      const res = await runPython(exec, machine, DETECT_SCRIPT, [JSON.stringify(signals)], 20000);
      const payload = parseJsonPayload(res.stdout, "provider detection");
      if (!payload?.ok || !Array.isArray(payload.found)) throw new Error("unexpected detection output");
      return payload.found;
    })().then(
      (found) => ({ ok: true, found }),
      () => ({ ok: false, error: "Could not detect providers on this machine." }),
    ),
    (async () => (knownAgents ? providersFromAgents(await knownAgents(machine ? { on: machine } : {}), ids) : null))().then(
      (found) => ({ ok: found !== null, found: found || [] }),
      () => ({ ok: false, found: [] }),
    ),
  ]);
  if (!probe.ok && !agents.ok) return { ok: false, found: [], error: probe.error || "detection failed" };
  const hit = new Set([...(probe.ok ? probe.found : []), ...agents.found]);
  return { ok: true, found: ids.filter((id) => hit.has(id)), error: null };
}

/**
 * What a detection result would change. `enabled`: ids shown now; `found`: ids
 * detected; `order`: every provider id in display order; `keep`: ids that must
 * stay (they have a saved profile); `complete`: false when some machine couldn't
 * be asked. Returns the ids to add and to hide, and the resulting list. Hides
 * nothing when nothing was found or a machine didn't answer, so a failed or
 * partial probe never hides a provider that may be in use.
 */
export function planDetection({ enabled, found, order, keep = [], complete = true }) {
  const on = new Set(enabled);
  const hit = new Set(found);
  const keepSet = new Set(keep);
  const add = order.filter((id) => hit.has(id) && !on.has(id));
  const hide = hit.size && complete ? order.filter((id) => on.has(id) && !hit.has(id) && !keepSet.has(id)) : [];
  const next = order.filter((id) => (on.has(id) || hit.has(id)) && !hide.includes(id));
  return { add, hide, next, changed: add.length > 0 || hide.length > 0 };
}
