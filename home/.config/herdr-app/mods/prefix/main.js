import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, openOverlay, focused, panes, theme, notify, nextCommand } from "herdr";

const MODIFIER_KEYS = new Set([
  "shift", "control", "ctrl", "alt", "option", "cmd", "super", "meta", "fn", "capslock",
]);

const HINTS = [
  ["G", "New worktree"],
  ["o", "Open worktree"],
  ["R", "Remove worktree"],
  ["w / g", "Picker"],
  ["N", "New space"],
  ["c", "New tab"],
  ["v / -", "Split right / down"],
  ["h j k l", "Focus pane"],
  ["x / z", "Close / zoom pane"],
  ["b", "Sidebar"],
  ["?", "Keybinds"],
  ["Ctrl+B", "Send Ctrl+B"],
];

export default class Prefix extends View {
  init(_props, cx) {
    const f = focused();
    this.target = {
      space: f?.space ?? null,
      folder: f?.cwd ?? panes().find((p) => p.focused)?.cwd ?? null,
      terminal: f?.terminal ?? null,
    };
    this.closed = false;
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(60, () => {
      if (!this.closed) this.handle.focus();
    });
    cx.spawn(async () => {
      for (;;) {
        const cmd = await nextCommand();
        if (cmd === "passthrough") this.passthrough();
      }
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    closeOverlay(props().overlay);
  }

  runAction(name, args) {
    this.close();
    run(name, args ?? {});
  }

  passthrough() {
    const terminal = this.target.terminal;
    this.close();
    if (terminal) run("terminal.send_key", { keys: "ctrl-b", terminal });
  }

  openWorktree(action) {
    const { space, folder } = this.target;
    this.close();
    if (!space && !folder) {
      notify({ title: "Worktree", body: "No active space.", level: "warning" });
      return;
    }
    const size = action === "open" ? { width: 560, height: 480 } : { width: 460, height: 280 };
    openOverlay({
      mod: "worktree",
      kind: "dialog",
      ...size,
      props: { space, folder, action },
    });
  }

  onKey(e, cx) {
    const key = (e.key ?? "").toLowerCase();
    if (MODIFIER_KEYS.has(key)) return;
    cx.stop_propagation();

    const mods = e.modifiers ?? {};
    const stroke = e.keystroke ?? "";
    const ch = e.key_char ?? "";

    if (key === "escape") return this.close();
    if (stroke === "ctrl-b") return this.passthrough();
    if (mods.control || mods.alt || mods.platform) return this.close();

    if (stroke === "shift-g" || ch === "G") return this.openWorktree("new");
    if (stroke === "o" || ch === "o") return this.openWorktree("open");
    if (stroke === "shift-r" || stroke === "r" || ch === "R" || ch === "r") return this.openWorktree("remove");
    if (stroke === "shift-n" || ch === "N") return this.runAction("space.new");
    if (stroke === "shift-w" || ch === "W") return this.runAction("space.rename");
    if (stroke === "shift-d" || ch === "D") return this.runAction("space.close");
    if (stroke === "w" || stroke === "g" || ch === "w" || ch === "g") return this.runAction("mod.open", { name: "picker" });
    if (stroke === "c" || ch === "c") return this.runAction("tab.new");
    if (stroke === "shift-t" || ch === "T") return this.runAction("tab.rename");
    if (stroke === "shift-x" || ch === "X") return this.runAction("tab.close");
    if (stroke === "n" || ch === "n") return this.runAction("tab.next");
    if (stroke === "p" || ch === "p") return this.runAction("tab.prev");
    if (/^[1-9]$/.test(ch)) return this.runAction("tab.select", { index: Number(ch) });
    if (stroke === "v" || ch === "v") return this.runAction("pane.split", { direction: "right" });
    if (key === "-" || ch === "-") return this.runAction("pane.split", { direction: "down" });
    if (stroke === "h" || ch === "h" || key === "left") return this.runAction("pane.go", { direction: "left" });
    if (stroke === "j" || ch === "j" || key === "down") return this.runAction("pane.go", { direction: "down" });
    if (stroke === "k" || ch === "k" || key === "up") return this.runAction("pane.go", { direction: "up" });
    if (stroke === "l" || ch === "l" || key === "right") return this.runAction("pane.go", { direction: "right" });
    if (stroke === "x" || ch === "x") return this.runAction("pane.close");
    if (stroke === "z" || ch === "z") return this.runAction("pane.zoom");
    if (stroke === "b" || ch === "b") return this.runAction("layout.toggle", { id: "sidebar" });
    if (stroke === "s" || ch === "s") return this.runAction("app.settings");
    if (key === "?" || ch === "?") return this.runAction("app.help");

    this.close();
  }

  render() {
    const t = theme();
    const cols = [HINTS.slice(0, 6), HINTS.slice(6)];
    const row = ([k, label]) =>
      h_flex()
        .items_center()
        .gap(8)
        .child(
          div()
            .w(58)
            .flex_none()
            .px(5)
            .py(1)
            .rounded(4)
            .bg(t.raised)
            .text_size(11)
            .font_semibold()
            .text_color(t.foreground)
            .child(k),
        )
        .child(div().text_size(12).text_color(t.foreground).child(label));

    return v_flex()
      .id("prefix")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .size_full()
      .p(14)
      .gap(10)
      .bg(t.popover)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(div().text_size(12).font_semibold().text_color(t.foreground).child("PREFIX  Ctrl+B"))
          .child(div().text_size(11).text_color(t.dim).child("Esc to cancel")),
      )
      .child(
        h_flex()
          .gap(18)
          .children(cols.map((items) => v_flex().flex_1().gap(5).children(items.map(row)))),
      );
  }
}
