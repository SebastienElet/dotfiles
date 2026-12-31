import { runPython } from "./providers/runtime.js";

// In-app equivalent of `scripts/install.sh --with-bar`.
//
// People who add this mod from herdr.dev/mods get only `mods/ai-usage-monitor/`
// and `keys.json`; the shell installer never runs. This module lets the mod set
// up its own bottom bar + cross-tab side panel from the Settings view:
// copy the shown layout (or `main`) to `main-usage`, insert our two blocks,
// and switch to it. Undo: switch back, then delete `main-usage.json` from a
// copy outside that layout (a layout switch restarts the copies inside it).

export const USAGE_LAYOUT = "main-usage";
export const BAR_BLOCK_ID = "ai-usage-bar";
export const PANEL_BLOCK_ID = "ai-usage-panel";
/** The mod block inside the panel column (the column is what toggles and gets rounded corners). */
export const PANEL_BODY_ID = "ai-usage-panel-body";
const MOD_NAME = "ai-usage-monitor";

/** Layout we came from before setup, so Undo can switch back. */
export const PREV_LAYOUT_STORAGE_KEY = "ai-usage-monitor:layout:previous";

function barBlock() {
  return {
    id: BAR_BLOCK_ID,
    type: "block",
    size: { px: 328 },
    content: { mod: MOD_NAME, props: { mode: "bar" } },
  };
}

function panelBody() {
  return { id: PANEL_BODY_ID, type: "block", content: { mod: MOD_NAME, props: { mode: "panel" } } };
}

// A column, like Herdr's own `panel`: layout `corners` only apply to rows,
// columns and stacks, so a plain block could never get the rounded frame the
// pane-gaps option gives Herdr's panel.
function panelBlock(hidden) {
  return {
    id: PANEL_BLOCK_ID,
    type: "column",
    hidden,
    size: { px: 390 },
    min: 300,
    max: 640,
    children: [panelBody()],
  };
}

/** Turns an older block-style panel into the column form, keeping its state. */
function migratePanelNode(tree) {
  const node = findLayoutNode(tree, PANEL_BLOCK_ID);
  if (!node || node.type !== "block" || node.content?.mod !== MOD_NAME) return false;
  const body = { ...panelBody(), content: node.content };
  delete node.content;
  node.type = "column";
  node.children = [body];
  return true;
}

// Look fields an option may copy from Herdr's `panel` onto ours (never
// visibility or size: toggle/show/hide would then be rejected).
const PANEL_LOOK_FIELDS = ["background", "corners", "padding", "radius", "border", "shadow"];

/**
 * Wherever a layout option restyles Herdr's `panel` (e.g. Pane gaps giving it
 * rounded corners), give our panel the same look in the same option value.
 */
function syncPanelOptionLooks(doc) {
  const options = doc && typeof doc.options === "object" && !Array.isArray(doc.options) ? doc.options : null;
  if (!options || !findLayoutNode(doc, "panel")) return false;
  let changed = false;
  for (const option of Object.values(options)) {
    const sets = option && typeof option.set === "object" && !Array.isArray(option.set) ? option.set : null;
    if (!sets) continue;
    for (const patch of Object.values(sets)) {
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) continue;
      const theirs = patch.panel;
      if (!theirs || typeof theirs !== "object" || Object.hasOwn(patch, PANEL_BLOCK_ID)) continue;
      const look = {};
      for (const field of PANEL_LOOK_FIELDS) if (Object.hasOwn(theirs, field)) look[field] = theirs[field];
      if (!Object.keys(look).length) continue;
      patch[PANEL_BLOCK_ID] = look;
      changed = true;
    }
  }
  return changed;
}

/** Depth-first search for a node by id in a layout tree. */
export function findLayoutNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  const children = Array.isArray(node.children) ? node.children : [];
  for (const child of children) {
    const hit = findLayoutNode(child, id);
    if (hit) return hit;
  }
  return null;
}

/** Which of our blocks the given layout tree already contains. */
export function usageBlocksIn(tree) {
  return {
    bar: !!findLayoutNode(tree, BAR_BLOCK_ID),
    panel: !!findLayoutNode(tree, PANEL_BLOCK_ID),
  };
}

/** True when a layout has anchors we can attach the bar and side panel to (classic `status` or new `sheet`/`work-bottom`). */
export function layoutHasAnchors(tree) {
  const hasBody = !!findLayoutNode(tree, "work-body");
  const hasBarAnchor = !!findLayoutNode(tree, "status") || !!findLayoutNode(tree, "work-bottom");
  return hasBody && hasBarAnchor;
}

// The bar row is at least as tall as Herdr's status bar (work-bottom is often an 8px spacer).
const BAR_ROW_MIN_PX = 28;
function barRowSize(size) {
  const px = size && typeof size.px === "number" ? size.px : 0;
  return px >= BAR_ROW_MIN_PX ? size : { px: BAR_ROW_MIN_PX };
}

/** Raises the row that directly contains the bar block to BAR_ROW_MIN_PX. */
function enforceBarRowMin(node) {
  if (!node || typeof node !== "object" || !Array.isArray(node.children)) return false;
  if (node.type === "row" && node.children.some((c) => c && c.id === BAR_BLOCK_ID)) {
    const size = node.size;
    if (!size || typeof size !== "object" || typeof size.px !== "number") return false; // flexible/weight-sized: leave it
    const next = barRowSize(size);
    if (next === size) return false;
    node.size = next;
    return true;
  }
  for (const child of node.children) if (enforceBarRowMin(child)) return true;
  return false;
}

/** Docks the bar at `anchorId` ("status" or "work-bottom"), searching the whole tree. */
function patchStatus(node, anchorId) {
  if (!node || typeof node !== "object" || !Array.isArray(node.children)) return false;
  const children = node.children;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (anchorId === "status" && child && typeof child === "object" && child.id === "status") {
      if (child.type === "row") {
        const sub = Array.isArray(child.children) ? child.children : (child.children = []);
        const j = sub.findIndex((sc) => sc && sc.id === BAR_BLOCK_ID);
        if (j >= 0) return false; // already present: keep the user's size/state
        child.size = barRowSize(child.size);
        sub.push(barBlock());
        return true;
      }
      children[i] = {
        id: "status",
        type: "row",
        size: barRowSize(child.size),
        resizable: false,
        divider: { width: 0, color: "border" },
        background: "chrome",
        children: [
          {
            id: "status-main",
            type: "block",
            size: { weight: 1 },
            content: child.content ?? { mod: "workspace-status" },
          },
          barBlock(),
        ],
      };
      return true;
    }
    if (anchorId === "work-bottom" && child && typeof child === "object" && child.id === "work-bottom") {
      // Keep whatever the person put in work-bottom: it becomes the row's
      // flexible first cell, with the bar docked to its right.
      children[i] = {
        id: "status",
        type: "row",
        size: barRowSize(child.size),
        resizable: false,
        divider: { width: 0, color: "border" },
        background: "chrome",
        children: [{ ...child, size: { weight: 1 } }, barBlock()],
      };
      return true;
    }
    if (patchStatus(child, anchorId)) return true;
  }
  return false;
}

function patchWorkBody(node, panelHidden) {
  if (!node || typeof node !== "object") return false;
  // New Herdr sheet layout: dock inside `sheet` so the panel shares the sheet's divider and corners.
  if (node.id === "sheet" && Array.isArray(node.children)) {
    if (node.children.some((c) => c && c.id === PANEL_BLOCK_ID)) return false;
    node.children.push(panelBlock(panelHidden));
    return true;
  }
  if (node.id === "work-body" && Array.isArray(node.children)) {
    const sheet = node.children.find((c) => c && c.id === "sheet" && Array.isArray(c.children));
    if (sheet) {
      if (sheet.children.some((c) => c && c.id === PANEL_BLOCK_ID)) return false;
      sheet.children.push(panelBlock(panelHidden));
      return true;
    }
    if (node.children.some((c) => c && c.id === PANEL_BLOCK_ID)) return false;
    node.children.push(panelBlock(panelHidden));
    return true;
  }
  for (const child of Array.isArray(node.children) ? node.children : []) {
    if (patchWorkBody(child, panelHidden)) return true;
  }
  return false;
}

/**
 * Adds the bar and panel blocks to a layout document (mutates and returns it).
 * Existing blocks are left as they are, so re-running is a no-op.
 */
export function patchUsageLayout(doc, { panelHidden = false } = {}) {
  // Look across the whole tree first: an older migration may have put a block
  // somewhere the anchor search below wouldn't revisit (e.g. the panel directly
  // under work-body when a `sheet` now exists). Never add a second copy.
  const present = usageBlocksIn(doc);
  // Prefer an existing `status` node anywhere in the tree; only use work-bottom
  // when there is none, so the result never holds two nodes with id "status".
  const addedBar = present.bar ? false : patchStatus(doc, "status") || patchStatus(doc, "work-bottom");
  // Rerun repair: the row that already holds the bar gets at least the minimum
  // height; a larger custom size is kept.
  const resizedBar = present.bar ? enforceBarRowMin(doc) : false;
  const migratedPanel = present.panel ? migratePanelNode(doc) : false;
  const addedPanel = present.panel ? false : patchWorkBody(doc, panelHidden);
  const styledPanel = findLayoutNode(doc, PANEL_BLOCK_ID) ? syncPanelOptionLooks(doc) : false;
  return {
    doc, addedBar, addedPanel, resizedBar, migratedPanel, styledPanel,
    changed: addedBar || addedPanel || resizedBar || migratedPanel || styledPanel,
  };
}

/** A layout name is a single file-name component: no separators, dots-only names or control characters. */
export function isSafeLayoutName(name) {
  return typeof name === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name) && !name.includes("..");
}

export function usageLayoutPath(appHomeDir) {
  return `${appHomeDir}/layouts/${USAGE_LAYOUT}.json`;
}

/**
 * Pure planning step: given main-usage.json's current text (null if absent)
 * and the source layout's text, returns what to write.
 * Re-running keeps the person's edits; a new file shows the panel so the
 * person sees setup worked. Returns { ok, created, changed, text, error }.
 */
export function planUsageLayout(existingText, sourceText, sourceName) {
  const created = existingText == null;
  const text = created ? sourceText : existingText;
  const label = created ? `${sourceName}.json` : `${USAGE_LAYOUT}.json`;
  if (text == null) return { ok: false, error: `layouts/${sourceName}.json not found` };
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: `${label} is not valid JSON: ${err?.message || err}` };
  }
  if (!layoutHasAnchors(doc)) {
    return { ok: false, error: `${label} has no "status" and "work-body" nodes to attach to` };
  }
  const result = patchUsageLayout(doc, { panelHidden: !created });
  const changed = created || result.changed;
  return {
    ok: true,
    created,
    changed,
    text: changed ? JSON.stringify(result.doc, null, 2) + "\n" : existingText,
  };
}

// Same descriptor-based guarantees as scripts/install.sh: the Herdr folder and
// layouts/ are opened without following symlinks, only regular files are read,
// and the write is a same-folder temp file + rename under a directory lock that
// only happens if the file still holds what was read (compared by SHA-256).
const LAYOUT_MAX_BYTES = 1048576;
const LAYOUT_IO_PY = `
import fcntl, hashlib, json, os, secrets, stat, sys

MAX = ${LAYOUT_MAX_BYTES}

def bail(code):
    sys.exit(code)

def open_folder(app_home, folder):
    app_home = os.path.abspath(app_home)
    if os.path.islink(app_home) or folder not in ("layouts", "."):
        bail(2)
    root_real = os.path.join(os.path.realpath(os.path.dirname(app_home)), os.path.basename(app_home))
    root_fd = os.open(root_real, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    if folder == ".":
        return root_fd
    try:
        return os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=root_fd)
    finally:
        os.close(root_fd)

def read_at(parent, name):
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "rb") as f:
        if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
            bail(2)
        data = f.read(MAX + 1)
    if len(data) > MAX:
        bail(2)
    return data.decode("utf-8")

def digest(text):
    return None if text is None else hashlib.sha256(text.encode("utf-8")).hexdigest()

def plain(name):
    return name.endswith(".json") and "/" not in name and not name.startswith(".")

op, app_home = sys.argv[1], sys.argv[2]
try:
    parent = open_folder(app_home, sys.argv[3])
except OSError:
    bail(2)
del sys.argv[3]
try:
    if op == "read":
        target, source = sys.argv[3], sys.argv[4]
        if not plain(target) or not plain(source):
            bail(2)
        existing = read_at(parent, target)
        src = read_at(parent, source) if existing is None else None
        print(json.dumps({"existing": existing, "existingDigest": digest(existing) or "-", "source": src}))
    elif op == "write":
        target, expected, text = sys.argv[3], sys.argv[4], sys.argv[5]
        if not plain(target):
            bail(2)
        fcntl.flock(parent, fcntl.LOCK_EX)
        if (digest(read_at(parent, target)) or "-") != expected:
            bail(3)
        if expected != "-":
            mode = stat.S_IMODE(os.stat(target, dir_fd=parent, follow_symlinks=False).st_mode)
        else:
            umask = os.umask(0)
            os.umask(umask)
            mode = 0o666 & ~umask
        tmp = "." + target + "." + secrets.token_hex(12) + ".tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(text)
                f.flush()
                os.fchmod(f.fileno(), mode)
                os.fsync(f.fileno())
            if (digest(read_at(parent, target)) or "-") != expected:
                bail(3)
            os.replace(tmp, target, src_dir_fd=parent, dst_dir_fd=parent)
            tmp = None
        finally:
            if tmp is not None:
                try:
                    os.unlink(tmp, dir_fd=parent)
                except OSError:
                    pass
    else:
        bail(2)
except (OSError, ValueError, UnicodeDecodeError):
    bail(2)
finally:
    os.close(parent)
`;

/**
 * Writes `main-usage.json` atomically (only if it still matches what was read).
 * Reads and writes go through the same symlink-refusing, regular-file-only
 * primitive as the shell installer. Never switches layouts: the caller switches
 * last, because a layout switch closes floating windows and restarts this copy.
 */
export async function writeUsageLayout({ exec, appHomeDir, sourceName }) {
  if (!isSafeLayoutName(sourceName)) {
    return { ok: false, error: `"${String(sourceName).slice(0, 64)}" is not a plain layout name` };
  }
  const target = `${USAGE_LAYOUT}.json`;
  const read = await runPython(exec, null, LAYOUT_IO_PY, ["read", appHomeDir, "layouts", target, `${sourceName}.json`], 5000);
  if (read.code !== 0) {
    return { ok: false, error: "The layouts folder or a layout file could not be read safely (symlink, non-regular or too large)." };
  }
  let files;
  try {
    files = JSON.parse(String(read.stdout || "").trim());
  } catch {
    return { ok: false, error: "Could not read the layout files." };
  }
  const existing = typeof files?.existing === "string" ? files.existing : null;
  const source = typeof files?.source === "string" ? files.source : null;
  const plan = planUsageLayout(existing, source, sourceName);
  if (plan.ok && plan.changed) {
    if (plan.text.length > LAYOUT_MAX_BYTES / 4) {
      return { ok: false, error: `${target} would be too large to write.` };
    }
    const expected = existing == null ? "-" : String(files.existingDigest || "");
    if (!/^(-|[0-9a-f]{64})$/.test(expected)) return { ok: false, error: "Could not read the layout files." };
    const write = await runPython(exec, null, LAYOUT_IO_PY, ["write", appHomeDir, "layouts", target, expected, plan.text], 5000);
    if (write.code === 3) return { ok: false, error: `${target} changed while writing; left unchanged. Try again.` };
    if (write.code !== 0) return { ok: false, error: `${target} could not be written safely.` };
  }
  return plan;
}

/** Validates and removes the layout relative to one pinned directory. */
export async function removeUsageLayout(exec, appHomeDir) {
  const result = await runPython(exec, null, `
import fcntl, json, os, stat, sys

def owns(node):
    if not isinstance(node, dict):
        return False
    content = node.get("content")
    if node.get("id") in ("ai-usage-bar", "ai-usage-panel", "ai-usage-panel-body") and isinstance(content, dict):
        if content.get("mod") == "ai-usage-monitor":
            return True
    children = node.get("children")
    return isinstance(children, list) and any(map(owns, children))

app_home = os.path.abspath(sys.argv[1])
name = sys.argv[2]
if os.path.islink(app_home) or "/" in name or name in ("", ".", ".."):
    sys.exit(2)
root_real = os.path.join(os.path.realpath(os.path.dirname(app_home)), os.path.basename(app_home))
root_fd = os.open(root_real, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
parent = None
try:
    parent = os.open("layouts", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=root_fd)
    fcntl.flock(parent, fcntl.LOCK_EX)
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    with os.fdopen(fd, "rb") as f:
        before = os.fstat(f.fileno())
        if not stat.S_ISREG(before.st_mode):
            sys.exit(2)
        data = f.read(1048577)
        if len(data) > 1048576 or not owns(json.loads(data)):
            sys.exit(2)
        after = os.stat(name, dir_fd=parent, follow_symlinks=False)
        if not os.path.samestat(before, after) or before.st_mtime_ns != after.st_mtime_ns:
            sys.exit(2)
        os.unlink(name, dir_fd=parent)
except (OSError, ValueError, TypeError):
    sys.exit(2)
finally:
    if parent is not None:
        os.close(parent)
    os.close(root_fd)
`, [appHomeDir, `${USAGE_LAYOUT}.json`], 5000);
  if (result.code !== 0) throw new Error("Could not safely remove the AI Usage Monitor layout.");
}

// The shipped keys.json binds both `cmd-shift-u` and `ctrl-shift-u` because it
// has no per-platform sections, and a herdr.dev install merges both. Only one
// is this platform's shortcut: the other would take a key from terminal
// programs (macOS `ctrl-shift-u`) for nothing.
const SHORTCUTS = { primary: "cmd-shift-u", other: "ctrl-shift-u" };

/** True for an action this mod's keys.json or installer binds. */
export function isOwnKeyAction(val) {
  if (val === "mod.open:ai-usage-monitor") return true;
  if (!val || typeof val !== "object" || Array.isArray(val)) return false;
  const args = val.args && typeof val.args === "object" && !Array.isArray(val.args) ? val.args : {};
  return (
    (val.command === "mod.open" && args.name === MOD_NAME) ||
    (val.command === "pane.split" && args.mod === MOD_NAME) ||
    (val.command === "layout.toggle" && args.id === PANEL_BLOCK_ID)
  );
}

/** The shortcut that is not this platform's: `ctrl-shift-u` on macOS, `cmd-shift-u` elsewhere. */
export function foreignShortcut(platform) {
  return platform === "macos" ? SHORTCUTS.other : SHORTCUTS.primary;
}

/**
 * Drops this mod's binding for the other platform's shortcut from each
 * keys.json section, but only where the same section also binds this
 * platform's shortcut to this mod: a key the person bound to anything else,
 * or set up on its own, stays. Mutates `doc`; returns how many it removed.
 */
export function pruneForeignShortcuts(doc, platform) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return 0;
  const drop = foreignShortcut(platform);
  const keep = drop === SHORTCUTS.other ? SHORTCUTS.primary : SHORTCUTS.other;
  let removed = 0;
  for (const section of Object.values(doc)) {
    if (!section || typeof section !== "object" || Array.isArray(section)) continue;
    if (!Object.prototype.hasOwnProperty.call(section, drop)) continue;
    if (isOwnKeyAction(section[drop]) && isOwnKeyAction(section[keep])) {
      delete section[drop];
      removed += 1;
    }
  }
  return removed;
}

/**
 * Applies pruneForeignShortcuts to `<app home>/keys.json` through the same
 * symlink-refusing, compare-and-swap writer as the layout. Returns the count
 * removed; 0 when there was nothing to do or the file could not be handled.
 */
export async function pruneShortcutsFile({ exec, appHomeDir, platform }) {
  const read = await runPython(exec, null, LAYOUT_IO_PY, ["read", appHomeDir, ".", "keys.json", "keys.json"], 5000);
  if (read.code !== 0) return 0;
  let files;
  let doc;
  try {
    files = JSON.parse(String(read.stdout || "").trim());
    if (typeof files?.existing !== "string") return 0;
    doc = JSON.parse(files.existing);
  } catch {
    return 0;
  }
  const removed = pruneForeignShortcuts(doc, platform);
  if (!removed) return 0;
  const expected = String(files.existingDigest || "");
  if (!/^[0-9a-f]{64}$/.test(expected)) return 0;
  const text = JSON.stringify(doc, null, 2) + "\n";
  if (text.length > LAYOUT_MAX_BYTES / 4) return 0;
  const write = await runPython(exec, null, LAYOUT_IO_PY, ["write", appHomeDir, ".", "keys.json", expected, text], 5000);
  return write.code === 0 ? removed : 0;
}
