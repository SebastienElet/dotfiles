import { View, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, theme, window } from "herdr";
import {
  SIDEBAR,
  DEFAULT_SIDEBAR_WIDTH,
  expanded,
  findNode,
  sidebarMode,
  rememberWidth,
  toggleSidebar,
} from "./sidebar.js";

const icon = (name, size) =>
  svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();

export default class SheetSideClean extends View {
  button(t, id, glyph, label, action) {
    return h_flex()
      .id(id)
      .size(26)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(7)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .cursor_pointer()
      .tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(action)
      .child(icon(glyph, 15));
  }

  top(t, narrow, mac) {
    const label = narrow
      ? "Expand sidebar"
      : sidebarMode() === "hide"
        ? "Hide sidebar"
        : "Fold sidebar";
    const toggle = this.button(
      t,
      "sheet-sidebar-toggle",
      "sidebar",
      label,
      toggleSidebar,
    );
    const hasLights = mac && !window()?.fullscreen;
    if (narrow) {
      const rail = h_flex().size_full().justify_center();
      return hasLights && window()?.titlebar === "none"
        ? rail
        : rail.pt(11).items_center().child(toggle);
    }
    return h_flex().size_full().pt(11).pr(8).items_center().justify_end().child(toggle);
  }

  render() {
    const t = theme();
    const root = layout();
    const node = findNode(root, SIDEBAR.id);
    const width = node?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    const narrow = !expanded(width);
    rememberWidth(root, node);
    return this.top(t, narrow, window()?.platform === "macos");
  }
}
