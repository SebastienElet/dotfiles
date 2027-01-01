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
  buildPromptPreview,
  buildViewModel,
  mergeDeliveryState,
  oneLine,
  parseState,
  pickNextFocusTarget,
} from "./model.js";
import {
  actionButton,
  badge,
  iconFor,
  renderArbitrerTab,
  renderBanners,
  renderFileTab,
  renderLaunchDrawer,
  renderPrsTab,
  renderTicketsTab,
  sourceChip,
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
    this.pollToken = 0;
    this.reading = false;
    this.refreshing = false;
    this.busyAction = null;
    this.actionNotice = null;
    this.replyingFp = null;
    this.productConfirm = null;
    this.arbitrateDrawerOpen = false;
    this.arbitrateRepo = null;
    this.lastDraftByFp = {};
    this.drawer = null;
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
    this.polling = false;
    this.pollToken += 1;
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
        if (command === "focus") this.handle.focus();
        else if (command === "refresh") this.triggerReadOnlyRefresh(cx);
        else if (command === "focus-next") this.focusNextUrgent(cx);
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
      this.parsed = { kind: "invalid", state: null, error: oneLine(err?.message ?? String(err), 120) };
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

  setConfig(key, value, cx) {
    this.runMutation(`cfg:${key}`, "cockpit-config", ["set", key, JSON.stringify(value)], cx, ACTION_TIMEOUT_MS, () => {
      this.setNotice("ok", `Configuration mise à jour (${key} = ${JSON.stringify(value)}).`);
    });
  }

  togglePin(workId, pin, cx) {
    this.runMutation(`cfg:pin:${workId}`, "cockpit-config", [pin ? "pin" : "unpin", workId], cx, ACTION_TIMEOUT_MS, () => {
      this.setNotice("ok", pin ? `${workId} priorisé en #1.` : `${workId} retiré des priorités.`);
    });
  }

  openLaunchDrawer(spec, cx) {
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
    if (!drawer || drawer.blockReason) return;
    const ctx = focused();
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
    if (ctx?.space) args.push("--space", ctx.space);
    if (ctx?.tab) args.push("--tab", ctx.tab);
    this.runMutation(drawer.actionKey, "cockpit-tick", args, cx, LAUNCH_TIMEOUT_MS, (stdout) => {
      this.drawer = null;
      let detail = "Session démarrée.";
      try {
        const parsed = JSON.parse(stdout);
        detail = parsed.first_message_sent
          ? `Session ${parsed.terminal_id} lancée (${parsed.run_id}).`
          : `Session ${parsed.terminal_id} ouverte — premier message non confirmé (${parsed.reason ?? "vérifier la CLI"}).`;
      } catch {
        // Keep generic message.
      }
      this.setNotice("ok", detail);
    });
  }

  editPrompt(promptPath) {
    if (checking() || !promptPath) return;
    exec("open", [promptPath], { timeout: 5_000 }).catch(() => null);
  }

  openReplyComposer(fp, cx, restoreDraft = false, prefill = "") {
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
    this.replyingFp = null;
    const initial =
      action === "decide" && item.proposal?.suggested_answer
        ? item.proposal.suggested_answer
        : optionKey
          ? `Option ${optionKey} retenue.`
          : "";
    this.productConfirm = { fp: item.fingerprint, action, optionKey };
    this.replyInput.set_value(initial);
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
    if (!confirm || confirm.fp !== item.fingerprint || !note || !item.product) return;
    const args = [confirm.action, "--id", item.product.id, "--if-revision", item.product.revision, "--note", note];
    if (confirm.action === "decide" && confirm.optionKey) {
      args.push("--option", confirm.optionKey);
    }
    this.runMutation(`product:${item.fingerprint}`, "cockpit-tick", args, cx, ACTION_TIMEOUT_MS, () => {
      this.productConfirm = null;
      this.replyInput.set_value("");
      this.replyInput.blur();
      this.setNotice(
        "ok",
        confirm.action === "defer"
          ? `${item.product.id} différé dans inbox.md.`
          : `Décision ${item.product.id} enregistrée dans inbox.md.`,
      );
    });
  }

  runArbitrate(repo, cx) {
    if (!repo) return;
    const ctx = focused();
    const args = ["arbitrate", "--repo", repo, "--mode", "prepare"];
    if (ctx?.space) args.push("--space", ctx.space);
    if (ctx?.tab) args.push("--tab", ctx.tab);
    this.runMutation("arbitrate", "cockpit-tick", args, cx, LAUNCH_TIMEOUT_MS, (stdout) => {
      this.arbitrateDrawerOpen = false;
      let detail = `Batch arbitre lancé sur ${repo} (Avec validation).`;
      try {
        const parsed = JSON.parse(stdout);
        detail = `Arbitre ${parsed.batch_id} lancé sur ${parsed.repo} (${parsed.item_count} demande(s), mode Avec validation).`;
      } catch {
        // Keep generic message.
      }
      this.setNotice("ok", detail);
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
    if (!item || !item.canInlineReply) return;
    this.submitReply(item, item.delivery === "uncertain", cx);
  }

  submitReply(item, confirmRetry, cx) {
    const answer = this.replyInput.value().trim();
    if (!answer || !item.terminal_id || this.busyAction) return;
    const fp = item.fingerprint;
    this.lastDraftByFp[fp] = answer;
    this.busyAction = `reply:${fp}`;
    this.localDeliveries[fp] = { state: "sending", updatedAt: Date.now() };
    this.actionNotice = null;
    cx.notify();
    const args = ["reply", "--id", item.fingerprint, "--terminal", item.terminal_id, "--fingerprint", fp, "--answer", answer];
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
          this.setNotice("ok", `Réponse remise à ${item.terminal_id}.`);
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

  interruptTerminal(item, cx) {
    if (!item.terminal_id) return;
    this.runMutation(
      `interrupt:${item.fingerprint}`,
      "cockpit-tick",
      ["interrupt", "--terminal", item.terminal_id, "--fingerprint", item.fingerprint],
      cx,
      ACTION_TIMEOUT_MS,
      () => this.setNotice("ok", `Signal d'interruption envoyé à ${item.terminal_id}.`),
    );
  }

  closeRun(terminalId, fingerprint, cx) {
    if (!terminalId) return;
    this.runMutation(
      `close:${fingerprint}`,
      "cockpit-tick",
      ["close", "--terminal", terminalId, "--fingerprint", fingerprint, "--state", "abandoned"],
      cx,
      ACTION_TIMEOUT_MS,
      () => this.setNotice("ok", `Terminal ${terminalId} fermé et retiré.`),
    );
  }

  focusTerminal(terminalId) {
    if (!terminalId) return;
    run("pane.focus", { terminal: terminalId });
  }

  peekTerminal(terminalId) {
    if (!terminalId) return;
    run("terminal.peek", { terminal: terminalId });
  }

  focusNextUrgent(cx) {
    const vm = buildViewModel(this.parsed.state, terminals(), Date.now(), this.localDeliveries);
    const target = pickNextFocusTarget(vm);
    if (!target) return;
    this.activeTab = target.tab;
    if (target.kind === "terminal") this.focusTerminal(target.terminal);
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

  renderHeader(t, vm, compact) {
    const overlay = props()?.overlay;
    const canHide = !overlay && this.hasLayoutNode(layout(), "cockpit");
    const active = vm?.state?.capacity?.active ?? 0;
    const maxActive = vm?.state?.capacity?.max_active ?? 0;
    return h_flex()
      .h(38).px(10).gap(6).flex_none().items_center().border_b(1).border_color(t.border)
      .child(div().font_semibold().text_size(12.5).text_color(t.foreground).text_ellipsis().child(compact ? "Cockpit" : "Cockpit · ce Mac"))
      .when(Boolean(vm), (row) => row.child(badge(t, `${active}/${maxActive}`, active >= maxActive ? t.working : t.done)))
      .child(div().flex_1())
      .child(
        h_flex()
          .id("cockpit-refresh").role("button").px(7).py(3).gap(4).rounded(5).items_center()
          .text_size(11).text_color(this.refreshing ? t.accent : t.muted).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.triggerReadOnlyRefresh(cx))
          .child(this.refreshing ? iconFor(t, "refresh", t.accent, 12).spin(900) : iconFor(t, "refresh", t.muted, 12))
          .when(!compact, (btn) => btn.child(this.refreshing ? "Lecture…" : "Rafraîchir")),
      )
      .when(Boolean(overlay) || canHide, (row) =>
        row.child(
          div()
            .id("cockpit-close").role("button").size(22).flex().items_center().justify_center().rounded(5)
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
    return h_flex()
      .id("cockpit-tablist").role("tab_list").px(8).py(6).gap(4).flex_none().items_center().border_b(1).border_color(t.border)
      .children(
        TABS.map((tab) => {
          const selected = this.activeTab === tab.id;
          const count = vm ? vm.counts[tab.id] : 0;
          const countColor = count > 0 && (tab.id === "arbitrer" || tab.id === "prs") ? t.blocked : count > 0 ? t.accent : t.dim;
          return h_flex()
            .id(`tab-${tab.id}`).role("tab").aria_selected(selected).flex_1().min_w(0)
            .px(compact ? 4 : 7).py(5).gap(4).rounded(6).items_center().justify_center().cursor_pointer()
            .bg(selected ? t.selected : t.chrome).border_1().border_color(selected ? t.accent : t.chrome)
            .hover((s) => s.bg(selected ? t.selected : t.hover))
            .on_click((_e, cx) => {
              this.activeTab = tab.id;
              cx.notify();
            })
            .child(div().text_size(compact ? 11 : 11.5).font_semibold().text_color(selected ? t.foreground : t.muted).text_ellipsis().child(tab.label))
            .when(Boolean(vm), (el) =>
              el.child(
                div().px(4).py(1).rounded(4).flex_none().text_size(10).font_semibold()
                  .text_color(countColor).bg(count > 0 ? `${countColor}22` : t.surface).child(String(count)),
              ),
            );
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

  renderFooter(t, vm, nowMs) {
    const repoCount = Object.keys(vm.state.sources?.repos ?? {}).length;
    return h_flex()
      .px(10).py(6).gap(6).flex_none().flex_wrap().items_center().border_t(1).border_color(t.border)
      .child(sourceChip(t, "hc", "hc", vm.hcSource, nowMs))
      .child(div().text_size(10.5).text_color(t.dim).child(`${repoCount} dépôt${repoCount > 1 ? "s" : ""} · maj ${vm.ageLabel}`));
  }

  render(cx) {
    if (!checking() && window()?.visible !== false) {
      if (!this.polling) this.startPolling(cx);
      if (!this.watching) this.startWatcher(cx);
    }

    const t = theme();
    const nowMs = Date.now();
    const compact = this.width < 360;
    const vm = buildViewModel(this.parsed.state, terminals(), nowMs, this.localDeliveries);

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
      peekTerminal: (terminalId) => this.peekTerminal(terminalId),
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
      cancelProductConfirm: (nextCx) => this.cancelProductConfirm(nextCx),
      submitProductDecision: (item, nextCx) => this.submitProductDecision(item, nextCx),
      toggleArbitrateDrawer: (nextCx) => {
        this.arbitrateDrawerOpen = !this.arbitrateDrawerOpen;
        if (!this.arbitrateRepo && vm?.arbitratableRepos?.length > 0) {
          this.arbitrateRepo = vm.arbitratableRepos[0];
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
      closeRun: (terminalId, fp, nextCx) => this.closeRun(terminalId, fp, nextCx),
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
      openTicketLaunch: (ticket, blockReason, nextCx) =>
        this.openLaunchDrawer(
          { actionKey: `launch:${ticket.work_id}`, kind: "ticket", workId: ticket.work_id, repo: ticket.repo, title: ticket.title, ifUpdatedAt: ticket.updated_at, blockReason, target: ticket },
          nextCx,
        ),
      openReviewLaunch: (review, blockReason, nextCx) =>
        this.openLaunchDrawer(
          { actionKey: `launch:${review.work_id}`, kind: "review", workId: review.work_id, repo: review.repo, title: review.title, ifSha: review.head_sha, blockReason, target: review },
          nextCx,
        ),
      openFixLaunch: (ticket, blockReason, nextCx) => {
        const forge = ticket.pr.url.includes("bitbucket.org") ? "bitbucket" : "github";
        const prWorkId =
          forge === "bitbucket"
            ? `bitbucket:${ticket.repo}/pull-requests/${ticket.pr.number}`
            : `github:${ticket.repo}/pull/${ticket.pr.number}`;
        this.openLaunchDrawer(
          {
            actionKey: `fix:${ticket.work_id}`,
            kind: "fix",
            workId: prWorkId,
            repo: ticket.repo,
            title: `${ticket.title} (PR #${ticket.pr.number})`,
            ifSha: ticket.pr.head_sha,
            blockReason,
            target: { repo: ticket.repo, number: ticket.pr.number, head_sha: ticket.pr.head_sha, failing_checks: ticket.pr.ci },
          },
          nextCx,
        );
      },
      openQueueLaunch: (entry, blockReason, nextCx) => {
        const ticket = (vm?.state?.tickets ?? []).find((item) => item.work_id === entry.work_id);
        const review = (vm?.state?.reviews ?? []).find((item) => item.work_id === entry.work_id);
        if (entry.kind === "ticket" && ticket) handlers.openTicketLaunch(ticket, blockReason, nextCx);
        else if (entry.kind === "review" && review) handlers.openReviewLaunch(review, blockReason, nextCx);
        else if (entry.kind === "fix" && ticket?.pr) handlers.openFixLaunch(ticket, blockReason, nextCx);
      },
    };

    const selectedArbitrateRepo =
      this.arbitrateRepo && vm?.arbitratableRepos?.includes(this.arbitrateRepo)
        ? this.arbitrateRepo
        : (vm?.arbitratableRepos?.[0] ?? null);

    const ui = {
      nowMs,
      compact,
      originFilter: this.originFilter,
      foldedSections: this.foldedSections,
      actionableOnly: this.activeTab === "tickets" ? this.ticketsActionableOnly : this.prsActionableOnly,
      busyAction: this.busyAction,
      replyingFp: this.replyingFp,
      productConfirm: this.productConfirm,
      arbitrateDrawerOpen: this.arbitrateDrawerOpen,
      arbitrateRepo: selectedArbitrateRepo,
      replyInput: this.replyInput,
      replyDraft: this.replyInput.value(),
    };

    return v_flex()
      .id("cockpit-root").size_full().min_h(0).bg(t.chrome).text_color(t.foreground).text_size(12.5)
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
          .id("cockpit-panel").role("tab_panel").flex_1().min_h(0).p(compact ? 8 : 10).gap(8)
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
              .children(renderBanners(t, vm, nowMs, compact, this.actionNotice))
              .when(Boolean(this.drawer), (panel) => panel.child(renderLaunchDrawer(t, this.drawer, ui, handlers)))
              .child(body);
          }),
      )
      .when(Boolean(vm), (el) => el.child(this.renderFooter(t, vm, nowMs)));
  }
}
