import { View, div, svg } from "gpui-kit";
import { ScrollHandle, h_flex, v_flex } from "gpui-base";
import {
  checking,
  closeOverlay,
  exec,
  home,
  layout,
  nextCommand,
  props,
  readTextFile,
  run,
  settings,
  terminals,
  theme,
  watchFolder,
  window,
} from "herdr";
import { TABS, buildViewModel, oneLine, parseState, pickNextFocusTarget } from "./model.js";
import {
  actionButton,
  badge,
  iconFor,
  renderArbitrerTab,
  renderBanners,
  renderFileTab,
  renderPrsTab,
  renderTicketsTab,
  sourceChip,
} from "./views.js";

const FALLBACK_POLL_MS = 10_000;
const WATCH_IDLE_RETRY_MS = 2_000;
const REFRESH_TIMEOUT_MS = 35_000;

export default class Cockpit extends View {
  init(initialProps, cx) {
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    const modProps = props() ?? initialProps ?? {};
    this.activeTab = this.validTab(modProps?.tab) ?? "arbitrer";
    this.originFilter = "all";
    this.ticketsActionableOnly = true;
    this.prsActionableOnly = true;
    this.foldedSections = new Set(["external_wait"]);
    this.width = 420;
    this.closed = false;
    this.watching = false;
    this.watchHandle = null;
    this.polling = false;
    this.pollToken = 0;
    this.reading = false;
    this.refreshing = false;
    this.refreshError = null;
    this.parsed = { kind: "loading", state: null, error: null };
    this.stateDir = this.resolveStateDir(modProps);
    this.stateFile = `${this.stateDir}/state.json`;

    if (checking()) return;
    this.loadState(cx);
    this.startCommands(cx);
    this.startWatcher(cx);
    this.startPolling(cx);
  }

  validTab(value) {
    return TABS.some((tab) => tab.id === value) ? value : null;
  }

  resolveStateDir(modProps) {
    if (typeof modProps?.stateDir === "string" && modProps.stateDir.length > 0) {
      return modProps.stateDir.replace(/\/+$/, "");
    }
    return `${home()}/.local/state/herdr-cockpit`;
  }

  async close() {
    this.closed = true;
    this.polling = false;
    this.pollToken += 1;
    this.stopWatcher();
  }

  stopWatcher() {
    this.watching = false;
    const handle = this.watchHandle;
    this.watchHandle = null;
    if (handle) {
      try {
        handle.cancel();
      } catch {
        // Best-effort cancellation on shutdown.
      }
    }
  }

  startWatcher(cx) {
    if (this.closed || this.watching || checking()) return;
    this.watching = true;
    cx.spawn(async (cx) => {
      while (!this.closed && this.watching) {
        if (window()?.visible === false) {
          this.stopWatcher();
          return;
        }
        try {
          const handle = watchFolder(this.stateDir);
          this.watchHandle = handle;
          const changed = await handle;
          if (this.watchHandle === handle) this.watchHandle = null;
          if (this.closed || !this.watching) return;
          if (changed.length > 0) {
            await this.readStateOnce();
            cx.notify();
          } else {
            await cx.sleep(WATCH_IDLE_RETRY_MS);
          }
        } catch {
          await cx.sleep(WATCH_IDLE_RETRY_MS);
        }
      }
    });
  }

  startPolling(cx) {
    if (this.closed || this.polling || checking()) return;
    this.polling = true;
    const token = ++this.pollToken;
    cx.timer.every(FALLBACK_POLL_MS, (cx) => {
      if (this.closed || token !== this.pollToken) return;
      if (window()?.visible === false) {
        this.polling = false;
        this.pollToken += 1;
        this.stopWatcher();
        return;
      }
      this.loadState(cx);
    });
  }

  startCommands(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (this.closed) return;
        if (command === "focus") {
          this.handle.focus();
        } else if (command === "refresh") {
          this.triggerReadOnlyRefresh(cx);
        } else if (command === "focus-next") {
          this.focusNextUrgent(cx);
        }
        cx.notify();
      }
    });
  }

  async readStateOnce() {
    if (this.reading) return;
    this.reading = true;
    try {
      const text = await readTextFile(this.stateFile);
      this.parsed = parseState(text);
    } catch (err) {
      this.parsed = {
        kind: "invalid",
        state: null,
        error: oneLine(err?.message ?? String(err), 120),
      };
    } finally {
      this.reading = false;
    }
  }

  loadState(cx) {
    if (this.closed || checking()) return;
    cx.spawn(async (cx) => {
      await this.readStateOnce();
      if (!this.closed) cx.notify();
    });
  }

  triggerReadOnlyRefresh(cx) {
    if (this.closed || checking() || this.refreshing) return;
    this.refreshing = true;
    this.refreshError = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec("cockpit-tick", ["once", "--read-only", "--json"], {
          timeout: REFRESH_TIMEOUT_MS,
        });
        if (res.code !== 0 && res.code !== 4) {
          this.refreshError = oneLine(res.stderr || res.stdout || `cockpit-tick code ${res.code}`, 120);
        }
      } catch (err) {
        this.refreshError = oneLine(err?.message ?? String(err), 120);
      } finally {
        this.refreshing = false;
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  focusTerminal(terminalId) {
    if (!terminalId) return;
    run("pane.focus", { terminal: terminalId });
  }

  focusNextUrgent(cx) {
    const vm = buildViewModel(this.parsed.state, terminals(), Date.now());
    const target = pickNextFocusTarget(vm);
    if (!target) return;
    this.activeTab = target.tab;
    if (target.kind === "terminal") {
      this.focusTerminal(target.terminal);
    } else {
      this.handle.focus();
    }
    cx.notify();
  }

  stepTab(delta, cx) {
    const current = TABS.findIndex((tab) => tab.id === this.activeTab);
    const next = (current + delta + TABS.length) % TABS.length;
    this.activeTab = TABS[next].id;
    cx.notify();
  }

  onKeyDown(event, cx) {
    const key = event?.key ?? event?.keystroke ?? "";
    if (key === "right" || key === "l") {
      this.stepTab(1, cx);
      cx.stop_propagation();
    } else if (key === "left" || key === "h") {
      this.stepTab(-1, cx);
      cx.stop_propagation();
    } else if (key === "home") {
      this.activeTab = TABS[0].id;
      cx.notify();
      cx.stop_propagation();
    } else if (key === "end") {
      this.activeTab = TABS[TABS.length - 1].id;
      cx.notify();
      cx.stop_propagation();
    } else if (key === "1" || key === "2" || key === "3" || key === "4") {
      this.activeTab = TABS[Number(key) - 1].id;
      cx.notify();
      cx.stop_propagation();
    } else if (key === "r") {
      this.triggerReadOnlyRefresh(cx);
      cx.stop_propagation();
    }
  }

  hasLayoutNode(node, id) {
    if (!node || typeof node !== "object") return false;
    if (node.id === id) return true;
    return Array.isArray(node.children) && node.children.some((child) => this.hasLayoutNode(child, id));
  }

  renderHeader(t, vm, compact) {
    const overlay = props()?.overlay;
    const canHide = !overlay && this.hasLayoutNode(layout(), "cockpit");
    const active = vm?.state?.capacity?.active ?? 0;
    const maxActive = vm?.state?.capacity?.max_active ?? 0;
    return h_flex()
      .h(38)
      .px(10)
      .gap(6)
      .flex_none()
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .child(
        div()
          .font_semibold()
          .text_size(12.5)
          .text_color(t.foreground)
          .text_ellipsis()
          .child(compact ? "Cockpit" : "Cockpit · ce Mac"),
      )
      .when(Boolean(vm), (row) =>
        row.child(badge(t, `${active}/${maxActive}`, active >= maxActive ? t.working : t.done)),
      )
      .child(div().flex_1())
      .child(
        h_flex()
          .id("cockpit-refresh")
          .role("button")
          .px(7)
          .py(3)
          .gap(4)
          .rounded(5)
          .items_center()
          .text_size(11)
          .text_color(this.refreshing ? t.accent : t.muted)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.triggerReadOnlyRefresh(cx))
          .child(
            this.refreshing
              ? iconFor(t, "refresh", t.accent, 12).spin(900)
              : iconFor(t, "refresh", t.muted, 12),
          )
          .when(!compact, (btn) => btn.child(this.refreshing ? "Lecture…" : "Rafraîchir")),
      )
      .when(Boolean(overlay) || canHide, (row) =>
        row.child(
          div()
            .id("cockpit-close")
            .role("button")
            .size(22)
            .flex()
            .items_center()
            .justify_center()
            .rounded(5)
            .text_color(t.dim)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click(() => {
              if (overlay) closeOverlay(overlay);
              else run("layout.hide", { id: "cockpit" });
            })
            .child(svg("mods/workspace-chrome/x.svg").size(13)),
        ),
      );
  }

  renderTabBar(t, vm, compact) {
    return h_flex()
      .id("cockpit-tablist")
      .role("tab_list")
      .px(8)
      .py(6)
      .gap(4)
      .flex_none()
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .children(
        TABS.map((tab) => {
          const selected = this.activeTab === tab.id;
          const count = vm ? vm.counts[tab.id] : 0;
          const countColor =
            count > 0 && (tab.id === "arbitrer" || tab.id === "prs")
              ? t.blocked
              : count > 0
                ? t.accent
                : t.dim;
          return h_flex()
            .id(`tab-${tab.id}`)
            .role("tab")
            .aria_selected(selected)
            .flex_1()
            .min_w(0)
            .px(compact ? 4 : 7)
            .py(5)
            .gap(4)
            .rounded(6)
            .items_center()
            .justify_center()
            .cursor_pointer()
            .bg(selected ? t.selected : t.chrome)
            .border_1()
            .border_color(selected ? t.accent : t.chrome)
            .hover((s) => s.bg(selected ? t.selected : t.hover))
            .on_click((_e, cx) => {
              this.activeTab = tab.id;
              cx.notify();
            })
            .child(
              div()
                .text_size(compact ? 11 : 11.5)
                .font_semibold()
                .text_color(selected ? t.foreground : t.muted)
                .text_ellipsis()
                .child(tab.label),
            )
            .when(Boolean(vm), (el) =>
              el.child(
                div()
                  .px(4)
                  .py(1)
                  .rounded(4)
                  .flex_none()
                  .text_size(10)
                  .font_semibold()
                  .text_color(countColor)
                  .bg(count > 0 ? `${countColor}22` : t.surface)
                  .child(String(count)),
              ),
            );
        }),
      );
  }

  renderEmptyState(t) {
    const isMissing = this.parsed.kind === "missing" || this.parsed.kind === "loading";
    return v_flex()
      .id("cockpit-empty")
      .p(12)
      .gap(8)
      .rounded(8)
      .bg(t.surface)
      .border_1()
      .border_color(isMissing ? t.border : `${t.blocked}66`)
      .child(
        h_flex()
          .gap(6)
          .items_center()
          .child(iconFor(t, "hc", isMissing ? t.working : t.blocked, 14))
          .child(
            div()
              .font_semibold()
              .text_size(12)
              .text_color(isMissing ? t.foreground : t.blocked)
              .child(isMissing ? "NO STATE — state.json introuvable" : "state.json illisible"),
          ),
      )
      .child(
        div()
          .text_size(11.5)
          .text_color(t.muted)
          .child(
            isMissing
              ? "Exécutez `cockpit-tick once --read-only --json` ou cliquez sur Rafraîchir pour générer la projection."
              : this.parsed.error ?? "Erreur de lecture JSON.",
          ),
      )
      .child(
        h_flex().child(
          actionButton(
            t,
            "empty-refresh",
            this.refreshing ? "Lecture en cours…" : "Rafraîchir (lecture seule)",
            this.refreshing,
            (cx) => this.triggerReadOnlyRefresh(cx),
            true,
          ),
        ),
      );
  }

  renderFooter(t, vm, nowMs) {
    const repoCount = Object.keys(vm.state.sources?.repos ?? {}).length;
    return h_flex()
      .px(10)
      .py(6)
      .gap(6)
      .flex_none()
      .flex_wrap()
      .items_center()
      .border_t(1)
      .border_color(t.border)
      .child(sourceChip(t, "hc", "hc", vm.hcSource, nowMs))
      .child(
        div()
          .text_size(10.5)
          .text_color(t.dim)
          .child(`${repoCount} dépôt${repoCount > 1 ? "s" : ""} · maj ${vm.ageLabel}`),
      );
  }

  render(cx) {
    if (!checking() && window()?.visible !== false) {
      if (!this.polling) this.startPolling(cx);
      if (!this.watching) this.startWatcher(cx);
    }

    const t = theme();
    const nowMs = Date.now();
    const compact = this.width < 360;
    const vm = buildViewModel(this.parsed.state, terminals(), nowMs);

    const handlers = {
      setOrigin: (origin, nextCx) => {
        this.originFilter = origin;
        nextCx.notify();
      },
      toggleSection: (id, nextCx) => {
        if (this.foldedSections.has(id)) this.foldedSections.delete(id);
        else this.foldedSections.add(id);
        nextCx.notify();
      },
      focusTerminal: (terminalId) => this.focusTerminal(terminalId),
      setActionableOnly: (value, nextCx) => {
        if (this.activeTab === "tickets") this.ticketsActionableOnly = value;
        else if (this.activeTab === "prs") this.prsActionableOnly = value;
        nextCx.notify();
      },
    };

    return v_flex()
      .id("cockpit-root")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .text_color(t.foreground)
      .text_size(12.5)
      .track_focus(this.handle)
      .on_key_down((event, nextCx) => this.onKeyDown(event, nextCx))
      .on_size_change((size, nextCx) => {
        const zoom = Number(settings()?.zoom) || 1;
        const nextWidth = Math.round((size?.width ?? 420) / zoom);
        if (Math.abs(nextWidth - this.width) >= 8) {
          this.width = nextWidth;
          nextCx.notify();
        }
      })
      .child(this.renderHeader(t, vm, compact))
      .child(this.renderTabBar(t, vm, compact))
      .child(
        v_flex()
          .id("cockpit-panel")
          .role("tab_panel")
          .flex_1()
          .min_h(0)
          .p(compact ? 8 : 10)
          .gap(8)
          .overflow_y_scrollbar()
          .mode("hover")
          .track_scroll(this.scroll)
          .when(Boolean(this.refreshError), (el) =>
            el.child(
              div()
                .id("cockpit-refresh-err")
                .p(8)
                .rounded(7)
                .bg(`${t.blocked}1a`)
                .border_1()
                .border_color(`${t.blocked}55`)
                .text_size(11)
                .text_color(t.blocked)
                .child(`Échec lecture seule : ${this.refreshError}`),
            ),
          )
          .when(!vm, (el) => el.child(this.renderEmptyState(t)))
          .when(Boolean(vm), (el) => {
            const ui = {
              nowMs,
              compact,
              originFilter: this.originFilter,
              foldedSections: this.foldedSections,
              actionableOnly:
                this.activeTab === "tickets" ? this.ticketsActionableOnly : this.prsActionableOnly,
            };
            const body =
              this.activeTab === "arbitrer"
                ? renderArbitrerTab(t, vm, ui, handlers)
                : this.activeTab === "file"
                  ? renderFileTab(t, vm, ui)
                  : this.activeTab === "tickets"
                    ? renderTicketsTab(t, vm, ui, handlers)
                    : renderPrsTab(t, vm, ui, handlers);
            return el.children(renderBanners(t, vm, nowMs, compact)).child(body);
          }),
      )
      .when(Boolean(vm), (el) => el.child(this.renderFooter(t, vm, nowMs)));
  }
}
