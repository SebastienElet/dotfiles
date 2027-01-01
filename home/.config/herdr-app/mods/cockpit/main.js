import { View, div, svg } from "gpui-kit";
import { ScrollHandle, TextareaState, h_flex, v_flex } from "gpui-base";
import {
  checking,
  closeOverlay,
  exec,
  focused,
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
import {
  TABS,
  applyOptimisticConfig,
  arbitrateBlockReason,
  buildPromptPreview,
  buildViewModel,
  defaultProductConfirmNote,
  drawerLaunchBlockReason,
  effectiveTicketPr,
  fixLaunchBlockReason,
  formatFixSummaryForPrompt,
  mergeDeliveryState,
  myPrFixLaunchBlockReason,
  oneLine,
  parseState,
  pickNextFocusTarget,
  prWorkIdForTicket,
  resolveQueueLaunch,
  reviewLaunchBlockReason,
  ticketLaunchBlockReason,
} from "./model.js";
import {
  actionButton,
  iconFor,
  renderArbitrerTab,
  renderBanners,
  renderFileTab,
  renderLaunchDrawer,
  renderPrsTab,
  renderTicketsTab,
} from "./views.js";

const FALLBACK_POLL_MS = 10_000;
const WATCH_IDLE_RETRY_MS = 2_000;
const REFRESH_TIMEOUT_MS = 35_000;
const LAUNCH_TIMEOUT_MS = 95_000;
const ACTION_TIMEOUT_MS = 20_000;

export default class Cockpit extends View {
  init(initialProps, cx) {
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.replyInput = TextareaState.new({ placeholder: "Votre réponse à l'agent…", rows: 3 });
    this.replyInput.on("change", (_event, nextCx) => nextCx.notify());
    this.replyInput.on("submit", (_event, nextCx) => this.submitActiveReply(nextCx));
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
    this.reading = false;
    this.pendingReread = false;
    this.readPromise = null;
    this.refreshing = false;
    this.busyAction = null;
    this.busyConfig = null;
    this.pendingConfig = null;
    this.actionNotice = null;
    this.replyingFp = null;
    this.productConfirm = null;
    this.arbitrateDrawerOpen = false;
    this.arbitrateRepo = null;
    this.lastDraftByFp = {};
    this.drawer = null;
    this.hoveredRow = null;
    this.localDeliveries = {};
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
    this.stopWatcher();
    this.replyInput?.release?.();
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
    cx.timer.every(FALLBACK_POLL_MS, (cx) => {
      if (this.closed) return;
      if (window()?.visible === false) {
        this.stopWatcher();
        return;
      }
      if (!this.watching) this.startWatcher(cx);
      this.loadState(cx);
    });
  }

  startCommands(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (this.closed) return;
        if (command === "focus") this.handle.focus();
        else if (command === "refresh") this.triggerReadOnlyRefresh(cx);
        else if (command === "focus-next") this.focusNextUrgent(cx);
        cx.notify();
      }
    });
  }

  effectiveState() {
    return applyOptimisticConfig(this.parsed.state, this.pendingConfig);
  }

  async readStateOnce() {
    if (this.closed) return;
    if (this.reading) {
      this.pendingReread = true;
      if (this.readPromise) await this.readPromise;
      return;
    }
    this.reading = true;
    const runRead = (async () => {
      try {
        do {
          this.pendingReread = false;
          try {
            const text = await readTextFile(this.stateFile);
            if (this.closed) return;
            this.parsed = parseState(text);
            for (const item of this.parsed.state?.interventions ?? []) {
              const local = this.localDeliveries[item.fingerprint];
              if (local) {
                const merged = mergeDeliveryState(item.delivery, local);
                if (merged === item.delivery && item.delivery !== "sending") {
                  delete this.localDeliveries[item.fingerprint];
                }
              }
            }
          } catch (err) {
            if (this.closed) return;
            this.parsed = { kind: "invalid", state: null, error: oneLine(err?.message ?? String(err), 120) };
          }
        } while (this.pendingReread && !this.closed);
      } finally {
        this.reading = false;
        this.readPromise = null;
      }
    })();
    this.readPromise = runRead;
    await runRead;
  }

  loadState(cx) {
    if (this.closed || checking()) return;
    cx.spawn(async (cx) => {
      await this.readStateOnce();
      if (!this.closed) cx.notify();
    });
  }

  setNotice(level, text) {
    this.actionNotice = { level, text: oneLine(text, 160) };
  }

  triggerReadOnlyRefresh(cx) {
    if (this.closed || checking() || this.refreshing) return;
    this.refreshing = true;
    this.actionNotice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec("cockpit-tick", ["once", "--read-only", "--json"], { timeout: REFRESH_TIMEOUT_MS });
        if (res.code !== 0 && res.code !== 4) {
          this.setNotice("error", res.stderr || res.stdout || `cockpit-tick code ${res.code}`);
        }
      } catch (err) {
        this.setNotice("error", err?.message ?? String(err));
      } finally {
        this.refreshing = false;
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  runMutation(key, cmd, args, cx, timeout = ACTION_TIMEOUT_MS, onSuccess = null) {
    if (this.closed || checking() || this.busyAction) return;
    this.busyAction = key;
    this.actionNotice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec(cmd, args, { timeout });
        if (res.code === 0) {
          if (onSuccess) onSuccess(res.stdout);
          await exec("cockpit-tick", ["once", "--read-only", "--json"], { timeout: REFRESH_TIMEOUT_MS }).catch(() => null);
        } else {
          this.setNotice(res.code === 6 ? "warn" : "error", res.stderr || res.stdout || `${cmd} code ${res.code}`);
        }
      } catch (err) {
        this.setNotice("error", err?.message ?? String(err));
      } finally {
        this.busyAction = null;
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  runConfigMutation(key, args, cx, optimistic = null) {
    if (this.closed || checking() || this.busyConfig) return;
    this.busyConfig = key;
    this.pendingConfig = optimistic;
    this.actionNotice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const res = await exec("cockpit-config", args, { timeout: ACTION_TIMEOUT_MS });
        if (res.code !== 0) {
          this.pendingConfig = null;
          this.setNotice(res.code === 6 ? "warn" : "error", res.stderr || res.stdout || `cockpit-config code ${res.code}`);
        }
      } catch (err) {
        this.pendingConfig = null;
        this.setNotice("error", err?.message ?? String(err));
      } finally {
        if (!this.closed) await this.readStateOnce();
        this.pendingConfig = null;
        this.busyConfig = null;
        if (!this.closed) cx.notify();
      }
    });
  }

  setConfig(key, value, cx) {
    this.runConfigMutation(
      `cfg:${key}`,
      ["set", key, JSON.stringify(value)],
      cx,
      { key, value },
    );
  }

  togglePin(workId, pin, cx) {
    this.runConfigMutation(
      `cfg:pin:${workId}`,
      [pin ? "pin" : "unpin", workId],
      cx,
    );
  }

  openLaunchDrawer(spec, cx) {
    if (this.drawer && this.drawer.actionKey === spec.actionKey) {
      this.drawer = null;
      cx.notify();
      return;
    }
    if (spec.blockReason) return;
    const promptPath = `${home()}/.config/herdr-cockpit/prompts/default/${spec.kind}.md`;
    this.drawer = {
      ...spec,
      template: "agy",
      promptPath,
      preview: buildPromptPreview(null, spec.kind, spec.target),
    };
    cx.notify();
    cx.spawn(async (cx) => {
      const text = await readTextFile(promptPath).catch(() => null);
      if (!this.closed && this.drawer && this.drawer.actionKey === spec.actionKey) {
        this.drawer = { ...this.drawer, preview: buildPromptPreview(text, spec.kind, spec.target) };
        cx.notify();
      }
    });
  }

  confirmLaunch(cx) {
    const drawer = this.drawer;
    if (!drawer) return;
    const vm = buildViewModel(this.effectiveState(), terminals(), Date.now(), this.localDeliveries);
    const liveBlockReason = drawerLaunchBlockReason(vm, drawer);
    if (liveBlockReason) {
      this.drawer = { ...drawer, blockReason: liveBlockReason };
      cx.notify();
      return;
    }
    const args =
      drawer.kind === "fix"
        ? ["fix", "--id", drawer.workId, "--if-sha", drawer.ifSha, "--template", drawer.template]
        : [
            "launch",
            "--kind",
            drawer.kind,
            "--id",
            drawer.workId,
            "--template",
            drawer.template,
            ...(drawer.kind === "ticket" ? ["--if-updated-at", drawer.ifUpdatedAt] : ["--if-sha", drawer.ifSha]),
          ];
    this.runMutation(drawer.actionKey, "cockpit-tick", args, cx, LAUNCH_TIMEOUT_MS, (stdout) => {
      this.drawer = null;
      try {
        const parsed = JSON.parse(stdout);
        if (parsed.first_message_sent === false) {
          this.setNotice("warn", `Session ${parsed.terminal_id} ouverte — premier message non confirmé (${parsed.reason ?? "vérifier la CLI"}).`);
        }
      } catch {
        // Ignore unparseable stdout when exit code is 0.
      }
    });
  }

  editPrompt(promptPath) {
    if (checking() || !promptPath) return;
    exec("open", [promptPath], { timeout: 5_000 }).catch(() => null);
  }

  openReplyComposer(fp, cx, restoreDraft = false, prefill = "") {
    if (this.replyingFp === fp) return;
    const vm = buildViewModel(this.parsed.state, terminals(), Date.now(), this.localDeliveries);
    const item = vm?.interventions.find((entry) => entry.fingerprint === fp);
    if (!item || !item.canInlineReply || item.delivery === "sending") return;
    this.productConfirm = null;
    this.replyingFp = fp;
    const initial = restoreDraft ? (this.lastDraftByFp[fp] ?? prefill) : prefill;
    this.replyInput.set_value(initial);
    this.replyInput.focus();
    cx.notify();
  }

  closeReplyComposer(cx) {
    this.replyingFp = null;
    this.replyInput.blur();
    cx.notify();
  }

  openProductConfirm(item, action, optionKey, cx) {
    if (!item?.canDecideProduct) return;
    if (this.productConfirm?.fp === item.fingerprint) return;
    this.replyingFp = null;
    const initial = defaultProductConfirmNote(item, action, optionKey);
    this.productConfirm = { fp: item.fingerprint, action, optionKey };
    this.replyInput.set_value(initial);
    this.replyInput.focus();
    cx.notify();
  }

  selectProductOption(item, optionKey, cx) {
    if (!item?.canDecideProduct) return;
    const current = this.productConfirm;
    if (!current || current.fp !== item.fingerprint) {
      this.openProductConfirm(item, "decide", optionKey, cx);
      return;
    }
    if (current.action !== "decide" || current.optionKey === optionKey) return;
    const prevDefault = defaultProductConfirmNote(item, current.action, current.optionKey);
    const currentNote = this.replyInput.value();
    this.productConfirm = { ...current, optionKey };
    if (currentNote.trim().length === 0 || currentNote === prevDefault) {
      this.replyInput.set_value(defaultProductConfirmNote(item, "decide", optionKey));
    }
    this.replyInput.focus();
    cx.notify();
  }

  cancelProductConfirm(cx) {
    this.productConfirm = null;
    this.replyInput.blur();
    cx.notify();
  }

  submitProductDecision(item, cx) {
    const confirm = this.productConfirm;
    const note = this.replyInput.value().trim();
    if (!item?.canDecideProduct || !confirm || confirm.fp !== item.fingerprint || !note || !item.product) return;
    const args = [confirm.action, "--id", item.product.id, "--if-revision", item.product.revision, "--note", note];
    if (confirm.action === "decide" && confirm.optionKey) {
      args.push("--option", confirm.optionKey);
    }
    this.runMutation(`product:${item.fingerprint}`, "cockpit-tick", args, cx, ACTION_TIMEOUT_MS, () => {
      this.productConfirm = null;
      this.replyInput.set_value("");
      this.replyInput.blur();
    });
  }

  runArbitrate(repo, cx) {
    if (!repo) return;
    const vm = buildViewModel(this.effectiveState(), terminals(), Date.now(), this.localDeliveries);
    const blockReason = arbitrateBlockReason(vm, repo);
    if (blockReason) {
      this.setNotice("warn", blockReason);
      cx.notify();
      return;
    }
    const ctx = focused();
    const args = ["arbitrate", "--repo", repo, "--mode", "prepare"];
    if (ctx?.space) args.push("--space", ctx.space);
    this.runMutation("arbitrate", "cockpit-tick", args, cx, LAUNCH_TIMEOUT_MS, () => {
      this.arbitrateDrawerOpen = false;
    });
  }

  submitActiveReply(cx) {
    const vm = buildViewModel(this.parsed.state, terminals(), Date.now(), this.localDeliveries);
    if (this.productConfirm) {
      const item = vm?.interventions.find((entry) => entry.fingerprint === this.productConfirm.fp);
      if (item && item.canDecideProduct) this.submitProductDecision(item, cx);
      return;
    }
    if (!this.replyingFp) return;
    const item = vm?.interventions.find((entry) => entry.fingerprint === this.replyingFp);
    if (!item || !item.canInlineReply || item.delivery === "sending") return;
    this.submitReply(item, item.delivery === "uncertain", cx);
  }

  submitReply(item, confirmRetry, cx) {
    const answer = this.replyInput.value().trim();
    if (!answer || !item?.fingerprint || this.busyAction) return;
    const vm = buildViewModel(this.parsed.state, terminals(), Date.now(), this.localDeliveries);
    const liveItem = vm?.interventions.find((entry) => entry.fingerprint === item.fingerprint);
    if (!liveItem || !liveItem.canInlineReply || liveItem.delivery === "sending" || !liveItem.terminal_id) return;
    const fp = liveItem.fingerprint;
    this.lastDraftByFp[fp] = answer;
    this.busyAction = `reply:${fp}`;
    this.localDeliveries[fp] = { state: "sending", updatedAt: Date.now() };
    this.actionNotice = null;
    cx.notify();
    const args = ["reply", "--id", liveItem.fingerprint, "--terminal", liveItem.terminal_id, "--fingerprint", fp, "--answer", answer];
    if (confirmRetry) args.push("--confirm-retry");
    cx.spawn(async (cx) => {
      try {
        const res = await exec("cockpit-tick", args, { timeout: ACTION_TIMEOUT_MS });
        if (res.code === 0) {
          this.localDeliveries[fp] = { state: "applied", updatedAt: Date.now() };
          delete this.lastDraftByFp[fp];
          this.replyingFp = null;
          this.replyInput.set_value("");
          this.replyInput.blur();
          await exec("cockpit-tick", ["once", "--read-only", "--json"], { timeout: REFRESH_TIMEOUT_MS }).catch(() => null);
        } else if (res.code === 6) {
          this.localDeliveries[fp] = { state: "uncertain", updatedAt: Date.now() };
          this.setNotice("warn", res.stderr || "Remise incertaine — utilisez Confirmer renvoi ou Rejoindre la CLI.");
        } else {
          this.localDeliveries[fp] = { state: res.code === 5 ? "stale" : "uncertain", updatedAt: Date.now() };
          this.setNotice("error", res.stderr || `cockpit-tick reply code ${res.code}`);
        }
      } catch (err) {
        this.localDeliveries[fp] = { state: "uncertain", updatedAt: Date.now() };
        this.setNotice("error", err?.message ?? String(err));
      } finally {
        this.busyAction = null;
        await this.readStateOnce();
        if (!this.closed) cx.notify();
      }
    });
  }

  isHcDown() {
    return (this.parsed.state?.sources?.hc?.ok ?? false) === false;
  }

  interruptTerminal(item, cx) {
    if (!item.terminal_id || this.isHcDown()) return;
    this.runMutation(
      `interrupt:${item.fingerprint}`,
      "cockpit-tick",
      ["interrupt", "--terminal", item.terminal_id, "--fingerprint", item.fingerprint],
      cx,
      ACTION_TIMEOUT_MS,
      () => {},
    );
  }

  closeRun(terminalId, fingerprint, cx, state = "abandoned") {
    if (!terminalId || !fingerprint || this.isHcDown()) return;
    const targetState = state === "to_resume" ? "to_resume" : "abandoned";
    const actionPrefix = targetState === "to_resume" ? "resume" : "close";
    this.runMutation(
      `${actionPrefix}:${fingerprint}`,
      "cockpit-tick",
      ["close", "--terminal", terminalId, "--fingerprint", fingerprint, "--state", targetState],
      cx,
      ACTION_TIMEOUT_MS,
      () => {},
    );
  }

  focusTerminal(terminalId) {
    if (!terminalId || this.isHcDown()) return;
    run("pane.focus", { terminal: terminalId });
  }

  peekTerminal(terminalId) {
    if (!terminalId || this.isHcDown()) return;
    run("terminal.peek", { terminal: terminalId });
  }

  focusNextUrgent(cx) {
    const vm = buildViewModel(this.parsed.state, terminals(), Date.now(), this.localDeliveries);
    const target = pickNextFocusTarget(vm);
    if (!target) return;
    this.activeTab = target.tab;
    if (target.kind === "terminal" && !vm.hcDown) this.focusTerminal(target.terminal);
    else this.handle.focus();
    cx.notify();
  }

  stepTab(delta, cx) {
    const current = TABS.findIndex((tab) => tab.id === this.activeTab);
    this.activeTab = TABS[(current + delta + TABS.length) % TABS.length].id;
    cx.notify();
  }

  onKeyDown(event, cx) {
    if (this.replyingFp || this.productConfirm) return;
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

  renderHeader(t, vm) {
    const overlay = props()?.overlay;
    const canHide = !overlay && this.hasLayoutNode(layout(), "cockpit");
    const active = vm?.state?.capacity?.active ?? 0;
    const maxActive = vm?.state?.capacity?.max_active ?? 0;
    const paused = Boolean(vm?.state?.paused);
    const busyCfg = Boolean(this.busyConfig);
    const pendingPause = this.busyConfig === "cfg:paused";
    const refreshTip = vm ? `Actualiser · maj ${vm.ageLabel}` : "Actualiser";
    return h_flex()
      .h(36).pl(14).pr(10).gap(8).flex_none().items_center()
      .child(div().font_medium().text_size(12).text_color(t.foreground).child("Cockpit"))
      .when(Boolean(vm), (row) =>
        row
          .child(
            div()
              .px(5).py(2).rounded(5).flex_none().text_size(11)
              .text_color(active >= maxActive ? t.working : t.dim)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .tooltip(`Agents actifs sur ce Mac (${active}/${maxActive})`)
              .child(`${active}/${maxActive}`),
          )
          .child(
            h_flex()
              .id("header-toggle-pause").role("button").px(6).py(2).gap(5).rounded(5).flex_none().items_center()
              .text_size(11)
              .text_color(pendingPause ? t.working : paused ? t.dim : t.muted)
              .when(busyCfg, (el) =>
                el
                  .opacity(0.55)
                  .tooltip(pendingPause ? "Confirmation en cours…" : "Modification de configuration en cours…"),
              )
              .when(!busyCfg, (el) =>
                el
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .tooltip(paused ? "Auto en pause — cliquer pour activer" : "Auto actif — cliquer pour mettre en pause")
                  .on_click((_e, cx) => this.setConfig("paused", !paused, cx)),
              )
              .child(div().size(5).rounded(3).flex_none().bg(pendingPause ? t.working : paused ? t.dim : t.done))
              .child(pendingPause ? (paused ? "Pause…" : "Auto…") : paused ? "Pause" : "Auto"),
          ),
      )
      .child(div().flex_1())
      .child(
        div()
          .id("cockpit-refresh").role("button").size(24).flex().items_center().justify_center().rounded(6)
          .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(refreshTip)
          .on_click((_e, cx) => this.triggerReadOnlyRefresh(cx))
          .child(this.refreshing ? iconFor(t, "refresh", t.foreground, 13).spin(900) : iconFor(t, "refresh", t.dim, 13)),
      )
      .when(Boolean(overlay) || canHide, (row) =>
        row.child(
          div()
            .id("cockpit-close").role("button").size(24).flex().items_center().justify_center().rounded(6)
            .text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click(() => {
              if (overlay) closeOverlay(overlay);
              else run("layout.hide", { id: "cockpit" });
            })
            .child(svg("mods/workspace-chrome/x.svg").size(13)),
        ),
      );
  }

  renderTabBar(t, vm, compact) {
    const foot = (side) =>
      svg(`mods/cockpit/icons/foot-${side}.svg`).size(9).absolute().bottom(0).text_color(t.background);
    return h_flex()
      .id("cockpit-tablist").role("tab_list").h(30).px(8).gap(2).flex_none().items_end()
      .children(
        TABS.map((tab, index) => {
          const selected = this.activeTab === tab.id;
          const count = vm ? vm.counts[tab.id] : 0;
          const countColor = selected ? t.muted : t.dim;
          const showLeftFoot = selected && index > 0 && !compact;
          const showRightFoot = selected && !compact;
          const tabEl = h_flex()
            .id(`tab-${tab.id}`).role("tab").aria_selected(selected)
            .h(30).px(compact ? 8 : 12).gap(6).rounded_t(9).items_center().flex_none().cursor_pointer()
            .text_size(compact ? 11.5 : 12)
            .when(selected, (el) => el.bg(t.background).font_medium().text_color(t.foreground))
            .when(!selected, (el) => el.text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)))
            .on_click((_e, cx) => {
              this.activeTab = tab.id;
              this.hoveredRow = null;
              cx.notify();
            })
            .child(div().child(tab.label))
            .when(Boolean(vm) && count > 0, (el) =>
              el.child(div().text_size(10.5).text_color(countColor).child(String(count))),
            );
          return h_flex()
            .id(`tab-slot-${tab.id}`).relative().h(30).items_start().flex_none()
            .when(showLeftFoot, (el) => el.pl(9))
            .when(showRightFoot, (el) => el.pr(9))
            .child(tabEl)
            .when(showLeftFoot, (el) => el.child(foot("left").left(0)))
            .when(showRightFoot, (el) => el.child(foot("right").right(0)));
        }),
      );
  }

  renderEmptyState(t) {
    const isMissing = this.parsed.kind === "missing" || this.parsed.kind === "loading";
    return v_flex()
      .id("cockpit-empty").p(12).gap(8).rounded(8).bg(t.surface).border_1().border_color(isMissing ? t.border : `${t.blocked}66`)
      .child(
        h_flex().gap(6).items_center()
          .child(iconFor(t, "hc", isMissing ? t.working : t.blocked, 14))
          .child(div().font_semibold().text_size(12).text_color(isMissing ? t.foreground : t.blocked).child(isMissing ? "NO STATE — state.json introuvable" : "state.json illisible")),
      )
      .child(
        div().text_size(11.5).text_color(t.muted).child(
          isMissing
            ? "Exécutez `cockpit-tick once --read-only --json` ou cliquez sur Rafraîchir pour générer la projection."
            : this.parsed.error ?? "Erreur de lecture JSON.",
        ),
      )
      .child(h_flex().child(actionButton(t, "empty-refresh", this.refreshing ? "Lecture en cours…" : "Rafraîchir (lecture seule)", this.refreshing, (cx) => this.triggerReadOnlyRefresh(cx), true)));
  }

  render(cx) {
    if (!checking() && window()?.visible !== false) {
      if (!this.polling) this.startPolling(cx);
      if (!this.watching) this.startWatcher(cx);
    }

    const t = theme();
    const nowMs = Date.now();
    const compact = this.width < 360;
    const vm = buildViewModel(this.effectiveState(), terminals(), nowMs, this.localDeliveries);

    const handlers = {
      setHoveredRow: (id, on, nextCx) => {
        if (on) this.hoveredRow = id;
        else if (this.hoveredRow === id) this.hoveredRow = null;
        nextCx.notify();
      },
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
      peekTerminal: (terminalId) => this.peekTerminal(terminalId),
      openUrl: (url, nextCx) => {
        if (typeof url === "string" && url.startsWith("https://")) nextCx.open_url(url);
      },
      setActionableOnly: (value, nextCx) => {
        if (this.activeTab === "tickets") this.ticketsActionableOnly = value;
        else if (this.activeTab === "prs") this.prsActionableOnly = value;
        nextCx.notify();
      },
      setConfig: (key, value, nextCx) => this.setConfig(key, value, nextCx),
      togglePin: (workId, pin, nextCx) => this.togglePin(workId, pin, nextCx),
      openReply: (fp, nextCx, restoreDraft = false, prefill = "") => this.openReplyComposer(fp, nextCx, restoreDraft, prefill),
      cancelReply: (nextCx) => this.closeReplyComposer(nextCx),
      openProductConfirm: (item, action, optionKey, nextCx) => this.openProductConfirm(item, action, optionKey, nextCx),
      selectProductOption: (item, optionKey, nextCx) => this.selectProductOption(item, optionKey, nextCx),
      cancelProductConfirm: (nextCx) => this.cancelProductConfirm(nextCx),
      submitProductDecision: (item, nextCx) => this.submitProductDecision(item, nextCx),
      toggleArbitrateDrawer: (nextCx) => {
        this.arbitrateDrawerOpen = !this.arbitrateDrawerOpen;
        if (!this.arbitrateRepo && vm?.arbitratableRepos?.length > 0) {
          this.arbitrateRepo =
            vm.arbitratableRepos.find((candidate) => !arbitrateBlockReason(vm, candidate)) ??
            vm.arbitratableRepos[0];
        }
        nextCx.notify();
      },
      setArbitrateRepo: (repo, nextCx) => {
        this.arbitrateRepo = repo;
        nextCx.notify();
      },
      runArbitrate: (repo, nextCx) => this.runArbitrate(repo, nextCx),
      submitReply: (item, retry, nextCx) => this.submitReply(item, retry, nextCx),
      interruptTerminal: (item, nextCx) => this.interruptTerminal(item, nextCx),
      closeRun: (terminalId, fp, nextCx, state = "abandoned") => this.closeRun(terminalId, fp, nextCx, state),
      closeDrawer: (nextCx) => {
        this.drawer = null;
        nextCx.notify();
      },
      setDrawerTemplate: (tpl, nextCx) => {
        if (this.drawer) this.drawer = { ...this.drawer, template: tpl };
        nextCx.notify();
      },
      editPrompt: (path) => this.editPrompt(path),
      confirmLaunch: (nextCx) => this.confirmLaunch(nextCx),
      openTicketLaunch: (ticket, nextCx) => {
        const blockReason = ticketLaunchBlockReason(vm, ticket);
        this.openLaunchDrawer(
          { actionKey: `launch:${ticket.work_id}`, kind: "ticket", workId: ticket.work_id, repo: ticket.repo, title: ticket.title, ifUpdatedAt: ticket.updated_at, blockReason, target: ticket },
          nextCx,
        );
      },
      openReviewLaunch: (review, nextCx) => {
        const blockReason = reviewLaunchBlockReason(vm, review);
        this.openLaunchDrawer(
          { actionKey: `launch:${review.work_id}`, kind: "review", workId: review.work_id, repo: review.repo, title: review.title, ifSha: review.head_sha, blockReason, target: review },
          nextCx,
        );
      },
      openFixLaunch: (ticket, nextCx) => {
        const prWorkId = prWorkIdForTicket(ticket);
        if (!prWorkId) return;
        const effectivePr = effectiveTicketPr(vm?.state, ticket);
        const blockReason = fixLaunchBlockReason(vm, ticket);
        this.openLaunchDrawer(
          {
            actionKey: `fix:${ticket.work_id}`,
            kind: "fix",
            workId: prWorkId,
            sourceWorkId: ticket.work_id,
            repo: ticket.repo,
            title: `${ticket.title} (PR #${ticket.pr.number})`,
            ifSha: ticket.pr.head_sha,
            blockReason,
            target: {
              repo: ticket.repo,
              number: ticket.pr.number,
              title: ticket.title,
              url: ticket.pr.url,
              branch: ticket.pr.head_ref ?? "auto",
              head_sha: ticket.pr.head_sha,
              failing_checks: formatFixSummaryForPrompt(effectivePr),
            },
          },
          nextCx,
        );
      },
      openPrFixLaunch: (pr, nextCx) => {
        if (!pr?.work_id) return;
        const blockReason = myPrFixLaunchBlockReason(vm, pr);
        this.openLaunchDrawer(
          {
            actionKey: `fix:${pr.work_id}`,
            kind: "fix",
            workId: pr.work_id,
            repo: pr.repo,
            title: `${pr.title} (PR #${pr.number})`,
            ifSha: pr.head_sha,
            blockReason,
            target: {
              repo: pr.repo,
              number: pr.number,
              title: pr.title,
              url: pr.url,
              branch: pr.head_ref ?? "auto",
              head_sha: pr.head_sha,
              failing_checks: formatFixSummaryForPrompt(pr),
            },
          },
          nextCx,
        );
      },
      openQueueLaunch: (entry, nextCx) => {
        const resolved = resolveQueueLaunch(vm, entry);
        if (resolved.blockReason || !resolved.target) return;
        if (resolved.kind === "ticket") handlers.openTicketLaunch(resolved.target, nextCx);
        else if (resolved.kind === "review") handlers.openReviewLaunch(resolved.target, nextCx);
        else if (resolved.kind === "fix") {
          if (resolved.targetKind === "pr") handlers.openPrFixLaunch(resolved.target, nextCx);
          else handlers.openFixLaunch(resolved.target, nextCx);
        }
      },
    };

    const selectedArbitrateRepo =
      this.arbitrateRepo && vm?.arbitratableRepos?.includes(this.arbitrateRepo)
        ? this.arbitrateRepo
        : (vm?.arbitratableRepos?.find((candidate) => !arbitrateBlockReason(vm, candidate)) ??
          vm?.arbitratableRepos?.[0] ??
          null);

    const activeDrawer = this.drawer
      ? { ...this.drawer, blockReason: drawerLaunchBlockReason(vm, this.drawer) }
      : null;

    const ui = {
      nowMs,
      compact,
      hoveredRow: this.hoveredRow,
      drawer: activeDrawer,
      originFilter: this.originFilter,
      foldedSections: this.foldedSections,
      actionableOnly: this.activeTab === "tickets" ? this.ticketsActionableOnly : this.prsActionableOnly,
      busyAction: this.busyAction,
      busyConfig: this.busyConfig,
      replyingFp: this.replyingFp,
      productConfirm: this.productConfirm,
      arbitrateDrawerOpen: this.arbitrateDrawerOpen,
      arbitrateRepo: selectedArbitrateRepo,
      replyInput: this.replyInput,
      replyDraft: this.replyInput.value(),
    };

    const firstTabActive = this.activeTab === TABS[0].id;
    return v_flex()
      .id("cockpit-root").size_full().min_h(0).bg(t.chrome).text_color(t.foreground).text_size(13)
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
      .child(this.renderHeader(t, vm))
      .child(this.renderTabBar(t, vm, compact))
      .child(
        v_flex()
          .id("cockpit-sheet").flex_1().min_h(0).mx(8).mb(8).bg(t.background).overflow_hidden()
          .when(firstTabActive, (el) => el.rounded_b(10).rounded_tr(10))
          .when(!firstTabActive, (el) => el.rounded(10))
          .child(
            v_flex()
              .id("cockpit-panel").role("tab_panel").flex_1().min_h(0).px(compact ? 8 : 12).py(10).gap(8)
              .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
              .when(!vm, (el) => el.child(this.renderEmptyState(t)))
              .when(Boolean(vm), (el) => {
                const body =
                  this.activeTab === "arbitrer"
                    ? renderArbitrerTab(t, vm, ui, handlers)
                    : this.activeTab === "file"
                      ? renderFileTab(t, vm, ui, handlers)
                      : this.activeTab === "tickets"
                        ? renderTicketsTab(t, vm, ui, handlers)
                        : renderPrsTab(t, vm, ui, handlers);
                return el
                  .children(
                    renderBanners(t, vm, nowMs, compact, this.actionNotice, (nextCx) => {
                      this.actionNotice = null;
                      nextCx.notify();
                    }),
                  )
                  .when(Boolean(activeDrawer), (panel) => panel.child(renderLaunchDrawer(t, activeDrawer, ui, handlers)))
                  .child(body);
              }),
          ),
      );
  }
}
