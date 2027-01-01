import { div, svg } from "gpui-kit";
import { Textarea, h_flex, v_flex } from "gpui-base";
import {
  CATEGORY_META,
  CATEGORY_ORDER,
  SOURCE_ICONS,
  TEMPLATES,
  arbitrateBlockReason,
  formatAge,
  hasDatedSource,
  isLostRun,
  isReviewActionable,
  isRunActive,
  isSourceDown,
  launchBlockReason,
  oneLine,
  shortRepo,
  shortSha,
} from "./model.js";

export function iconFor(t, key, color = t.dim, size = 13) {
  return svg(SOURCE_ICONS[key] ?? SOURCE_ICONS.hc).size(size).flex_none().text_color(color);
}

export function badge(t, label, color, bg = null) {
  return div()
    .px(5).py(1).rounded(4).flex_none()
    .text_size(10.5).font_medium()
    .text_color(color).bg(bg ?? `${color}1c`)
    .child(label);
}

function statusDot(color, tip = null) {
  const el = div().size(7).rounded(4).flex_none().bg(color);
  return tip ? el.tooltip(tip) : el;
}

function drawerBox(t, id, borderColor = t.border) {
  return v_flex().id(id).p(10).gap(7).rounded(8).bg(t.popover).border_1().border_color(borderColor);
}

function emptyRow(t, text) {
  return div().px(8).py(10).text_size(12).text_color(t.dim).child(text);
}

function hairline(t) {
  return div().h(1).mx(8).my(4).bg(t.border).flex_none();
}

export function chipButton(t, id, label, active, onClick) {
  return div()
    .id(id).px(7).py(3).rounded(5).flex_none()
    .text_size(11).font_medium().cursor_pointer()
    .when(active, (el) => el.bg(t.selected).text_color(t.foreground))
    .when(!active, (el) => el.text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)))
    .on_click((_e, cx) => onClick(cx))
    .child(label);
}

export function actionButton(t, id, label, disabled, onClick, primary = false, disabledReason = null) {
  let el = div()
    .id(id).role("button").px(7).py(3).rounded(5).flex_none()
    .text_size(11.5).font_medium();
  if (disabled) {
    el = el.text_color(t.dim).opacity(0.55);
    if (disabledReason) el = el.tooltip(disabledReason);
  } else if (primary) {
    el = el.bg(t.solid).text_color(t.solid_foreground).cursor_pointer().hover((s) => s.opacity(0.88));
  } else {
    el = el.text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.raised).text_color(t.foreground));
  }
  if (!disabled && onClick) {
    el = el.on_click((_e, cx) => {
      cx.stop_propagation();
      onClick(cx);
    });
  }
  return el.child(label);
}

function stepButton(t, id, label, disabled, onClick) {
  let el = div()
    .id(id).role("button").size(20).flex().items_center().justify_center().rounded(5).flex_none()
    .text_size(12).text_color(disabled ? t.dim : t.muted);
  if (!disabled && onClick) {
    el = el.cursor_pointer().hover((s) => s.bg(t.raised).text_color(t.foreground)).on_click((_e, cx) => {
      cx.stop_propagation();
      onClick(cx);
    });
  } else {
    el = el.opacity(0.45);
  }
  return el.child(label);
}

function sectionHeader(t, id, label, count = null, tint = null, right = null, onClick = null) {
  let el = h_flex()
    .id(id).h(28).px(8).pt(6).gap(6).flex_none().items_center()
    .text_size(11).font_medium();
  if (onClick) {
    el = el.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => onClick(cx));
  }
  el = el.child(div().text_color(tint ?? t.dim).child(label));
  if (count !== null) {
    el = el.child(div().text_color(t.dim).child(String(count)));
  }
  el = el.child(div().flex_1());
  if (right) el = el.child(right);
  return el;
}

function flatRow(t, id, { hovered, expanded, onHover, onClick }) {
  let el = h_flex()
    .id(id).px(8).py(6).gap(8).rounded(8).items_center()
    .when(Boolean(onClick), (r) => r.cursor_pointer())
    .when(expanded, (r) => r.bg(t.selected))
    .when(!expanded, (r) => r.hover((s) => s.bg(t.hover)))
    .on_hover((on, cx) => onHover(id, on, cx));
  if (onClick) {
    el = el.on_click((_e, cx) => onClick(cx));
  }
  return el;
}

function ciDotColor(t, ci) {
  if (ci === "pass") return { label: "CI ✓", color: t.done };
  if (ci === "fail") return { label: "CI ✕", color: t.blocked };
  if (ci === "pending") return { label: "CI …", color: t.working };
  return { label: "CI —", color: t.dim };
}

function verdictText(t, verdict, headSha) {
  if (!verdict) return null;
  const stale = verdict.sha !== headSha;
  const prefix = stale ? "SHA obsolète · " : "";
  if (verdict.value === "changes-needed") return { label: `${prefix}Corrections demandées`, color: t.blocked };
  if (verdict.value === "approved") {
    return { label: stale ? "Approuvée (ancien SHA)" : "Approuvée", color: stale ? t.working : t.done };
  }
  return { label: `${prefix}Commentée`, color: t.working };
}

function noticeBanner(t, id, tone, tag, message, onDismiss = null) {
  let el = h_flex()
    .id(id).px(9).py(6).gap(6).rounded(7).items_center()
    .bg(`${tone}18`).border_1().border_color(`${tone}44`)
    .child(badge(t, tag, tone))
    .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.foreground).child(message));
  if (onDismiss) {
    el = el.child(
      div()
        .id(`${id}-dismiss`).px(4).py(1).rounded(4).cursor_pointer()
        .text_size(12).text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => onDismiss(cx))
        .child("×"),
    );
  }
  return el;
}

export function renderBanners(t, vm, nowMs, compact, actionNotice, onDismissNotice = null) {
  const banners = [];
  if (actionNotice) {
    const tone = actionNotice.level === "error" ? t.blocked : actionNotice.level === "warn" ? t.working : t.done;
    const tag = actionNotice.level === "error" ? "ERREUR" : actionNotice.level === "warn" ? "ATTENTION" : "ACTION";
    banners.push(noticeBanner(t, "banner-notice", tone, tag, actionNotice.text, onDismissNotice));
  }
  if (vm.stale) {
    banners.push(noticeBanner(t, "banner-stale", t.working, "OBSOLÈTE", `État daté de ${vm.ageLabel} (> 15 min). Actualisez avant d'agir.`));
  }
  if (vm.failedSources.length > 0) {
    const title = vm.hcDown
      ? "Herdr Core indisponible — actions terminaux désactivées"
      : `Source en erreur (${vm.failedSources.length})`;
    banners.push(
      v_flex()
        .id("banner-sources").p(8).gap(4).rounded(7)
        .bg(`${t.blocked}14`).border_1().border_color(`${t.blocked}44`)
        .child(div().font_medium().text_size(11.5).text_color(t.blocked).child(title))
        .children(
          vm.failedSources.slice(0, 4).map((src) =>
            h_flex().gap(6).items_center()
              .child(iconFor(t, src.iconKey, t.blocked, 11))
              .child(
                div().flex_1().min_w(0).text_size(11).text_color(t.foreground)
                  .child(`${src.label} (${formatAge(src.observed_at, nowMs)}) : ${oneLine(src.error ?? "indisponible", compact ? 64 : 110)}`),
              ),
          ),
        ),
    );
  }
  return banners;
}

export function renderLaunchDrawer(t, drawer, ui, handlers) {
  if (!drawer) return null;
  const blocked = Boolean(drawer.blockReason);
  const busy = ui.busyAction === drawer.actionKey;
  return drawerBox(t, "launch-drawer", t.border)
    .child(
      h_flex().gap(6).items_center()
        .child(div().text_size(11.5).font_medium().text_color(t.foreground).truncate().flex_1().child(`${drawer.kind} · ${shortRepo(drawer.repo)}`))
        .child(actionButton(t, "drawer-cancel", "Fermer", busy, (cx) => handlers.closeDrawer(cx))),
    )
    .child(div().text_size(12).text_color(t.muted).child(oneLine(drawer.title, 110)))
    .child(
      h_flex().gap(4).flex_wrap().items_center()
        .child(div().text_size(11).text_color(t.dim).child("Profil"))
        .children(
          TEMPLATES.map((tpl) =>
            chipButton(t, `tpl-${tpl}`, tpl, drawer.template === tpl, (cx) => handlers.setDrawerTemplate(tpl, cx)),
          ),
        ),
    )
    .child(
      v_flex().p(8).gap(4).rounded(6).bg(t.chrome)
        .child(
          h_flex().items_center().justify_between()
            .child(div().text_size(10.5).text_color(t.dim).truncate().child(drawer.promptPath))
            .child(actionButton(t, "drawer-edit-prompt", "Éditer", false, () => handlers.editPrompt(drawer.promptPath))),
        )
        .child(div().text_size(11.5).text_color(t.muted).child(drawer.preview)),
    )
    .when(blocked, (el) =>
      el.child(div().text_size(11).text_color(t.blocked).child(`Bloqué : ${drawer.blockReason}`)),
    )
    .child(
      h_flex().gap(6).items_center().justify_end()
        .child(
          actionButton(
            t,
            "drawer-confirm",
            busy ? "Lancement…" : "Confirmer",
            blocked || busy,
            (cx) => handlers.confirmLaunch(cx),
            true,
            drawer.blockReason,
          ),
        ),
    );
}

function renderProposalBlock(t, proposal, compact) {
  const sources = (proposal.sources ?? [])
    .filter((src) => src?.label && src?.date)
    .map((src) => `${src.label} (${src.date})`)
    .join(" · ");
  return v_flex()
    .p(7).gap(3).rounded(6).bg(t.chrome)
    .child(
      h_flex().gap(6).flex_wrap().items_center()
        .child(div().text_size(11).font_medium().text_color(t.accent).child("Proposition arbitre"))
        .when(Boolean(proposal.option_key), (row) => row.child(badge(t, `Option ${proposal.option_key}`, t.accent)))
        .when(Boolean(sources), (row) => row.child(div().text_size(10.5).text_color(t.dim).child(oneLine(sources, 70)))),
    )
    .when(Boolean(proposal.rationale), (el) =>
      el.child(div().text_size(11).text_color(t.muted).child(oneLine(proposal.rationale, compact ? 100 : 180))),
    )
    .when(Boolean(proposal.suggested_answer), (el) =>
      el.child(div().text_size(11).text_color(t.foreground).child(`Brouillon : ${oneLine(proposal.suggested_answer, compact ? 90 : 160)}`)),
    );
}

function renderProductDetails(t, item, ui, handlers) {
  const product = item.product;
  const options = product?.options ?? [];
  const unlocks = product?.unlocks ?? [];
  const affects = product?.affects ?? [];
  const confirm = ui.productConfirm?.fp === item.fingerprint ? ui.productConfirm : null;
  const busy = ui.busyAction === `product:${item.fingerprint}`;
  const noteEmpty = ui.replyDraft.trim().length === 0;

  return v_flex()
    .gap(5).pl(10).pr(4).pb(6)
    .when(unlocks.length > 0 || affects.length > 0, (el) =>
      el.child(
        h_flex().gap(5).flex_wrap().items_center()
          .when(unlocks.length > 0, (row) => row.child(div().text_size(11).text_color(t.done).child(`Débloque : ${unlocks.join(", ")}`)))
          .when(affects.length > 0 && unlocks.length === 0, (row) => row.child(div().text_size(11).text_color(t.working).child(`Impacte : ${affects.join(", ")}`))),
      ),
    )
    .when(options.length > 0, (el) =>
      el.child(
        v_flex().gap(2).children(
          options.map((opt) => {
            const selected = confirm?.optionKey === opt.key;
            const datedRec = hasDatedSource(opt);
            return h_flex()
              .id(`opt-${item.fingerprint}-${opt.key}`)
              .px(7).py(5).gap(6).rounded(6).items_center().cursor_pointer()
              .bg(selected ? t.selected : t.chrome)
              .hover((s) => s.bg(selected ? t.selected : t.hover))
              .on_click((_e, cx) => handlers.openProductConfirm(item, "decide", opt.key, cx))
              .child(div().text_size(11).font_medium().text_color(selected ? t.accent : t.dim).child(opt.key))
              .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.foreground).child(oneLine(opt.label, ui.compact ? 58 : 108)))
              .when(datedRec, (row) => row.child(badge(t, `recommandé · ${opt.source_date}`, t.accent)));
          }),
        ),
      ),
    )
    .when(Boolean(confirm), (el) =>
      el.child(
        drawerBox(t, `prod-drawer-${item.fingerprint}`, t.border)
          .child(
            div().font_medium().text_size(11.5).text_color(t.foreground).child(
              confirm.action === "defer"
                ? `Reporter ${product.id} dans inbox.md`
                : `Décider ${product.id}${confirm.optionKey ? ` · Option ${confirm.optionKey}` : ""} dans inbox.md`,
            ),
          )
          .child(Textarea.new(ui.replyInput).w_full().h(52).text_size(12).text_color(t.foreground))
          .child(
            h_flex().gap(6).items_center().justify_end()
              .child(actionButton(t, `prod-cancel-${item.fingerprint}`, "Annuler", busy, (cx) => handlers.cancelProductConfirm(cx)))
              .child(
                actionButton(
                  t,
                  `prod-confirm-${item.fingerprint}`,
                  busy ? "Écriture…" : confirm.action === "defer" ? "Confirmer report" : "Confirmer décision",
                  busy || noteEmpty,
                  (cx) => handlers.submitProductDecision(item, cx),
                  true,
                ),
              ),
          ),
      ),
    );
}

function renderArbitratorDrawer(t, vm, ui, handlers) {
  if (!ui.arbitrateDrawerOpen) return null;
  const repo = ui.arbitrateRepo;
  const blockReason = arbitrateBlockReason(vm, repo);
  const busy = ui.busyAction === "arbitrate";
  return drawerBox(t, "arbitrator-bar", t.border)
    .child(
      h_flex().gap(6).items_center().justify_between()
        .child(div().font_medium().text_size(11.5).text_color(t.foreground).child("Arbitre · par dépôt"))
        .child(actionButton(t, "arb-close", "Fermer", false, (cx) => handlers.toggleArbitrateDrawer(cx))),
    )
    .child(
      h_flex().gap(4).flex_wrap().items_center()
        .child(div().text_size(11).text_color(t.dim).child("Dépôt"))
        .children(
          vm.arbitratableRepos.map((candidate) =>
            chipButton(t, `arb-repo-${candidate}`, shortRepo(candidate), repo === candidate, (cx) =>
              handlers.setArbitrateRepo(candidate, cx),
            ),
          ),
        ),
    )
    .child(
      h_flex().gap(6).flex_wrap().items_center()
        .child(
          actionButton(
            t,
            "arb-run-prepare",
            busy ? "Préparation…" : "Avec validation",
            Boolean(blockReason) || busy,
            (cx) => handlers.runArbitrate(repo, cx),
            !blockReason,
            blockReason,
          ),
        )
        .child(
          actionButton(
            t,
            "arb-full-auto",
            "Full auto (verrouillé)",
            true,
            null,
            false,
            vm.arbitrator.full_auto_blockers.join(" · "),
          ),
        ),
    )
    .when(Boolean(blockReason), (panel) =>
      panel.child(div().text_size(11).text_color(t.blocked).child(`Avec validation désactivé : ${blockReason}`)),
    )
    .child(
      v_flex().gap(2).p(7).rounded(6).bg(t.chrome)
        .child(div().text_size(10.5).text_color(t.dim).child("Full auto verrouillé — prérequis P0 :"))
        .children(
          vm.arbitrator.full_auto_blockers.map((blocker) =>
            div().text_size(10.5).text_color(t.muted).child(`• ${blocker}`),
          ),
        ),
    );
}

function renderInterventionItem(t, vm, item, ui, handlers) {
  const rowId = `int-${item.fingerprint}`;
  const canFocus = Boolean(item.terminal_id && !vm.hcDown && !item.terminalMissing);
  const isReplying = ui.replyingFp === item.fingerprint;
  const isProductConfirming = ui.productConfirm?.fp === item.fingerprint;
  const hovered = ui.hoveredRow === rowId;
  const expanded = isReplying || isProductConfirming;
  const showActions = hovered || expanded;
  const busy =
    ui.busyAction === `reply:${item.fingerprint}` ||
    ui.busyAction === `close:${item.fingerprint}` ||
    ui.busyAction === `product:${item.fingerprint}`;
  const draftEmpty = ui.replyDraft.trim().length === 0;
  const keyText = item.product?.id ?? item.terminal_id ?? (item.origin === "product" ? "inbox" : "hc");
  const subParts = [
    item.repo ? shortRepo(item.repo) : item.product?.project,
    item.terminalMissing ? "Terminal disparu" : null,
    item.blockedTerminal ? "Blocage CLI" : null,
    item.delivery && item.delivery !== "none" ? `Remise : ${item.delivery}` : null,
    item.body ? oneLine(item.body, 70) : null,
  ].filter(Boolean);
  const dotColor =
    item.blockedTerminal || item.delivery === "uncertain" || item.delivery === "stale"
      ? t.blocked
      : item.origin === "product"
        ? t.accent
        : item.terminalMissing
          ? t.working
          : t.muted;

  return v_flex()
    .gap(2)
    .child(
      flatRow(t, rowId, {
        hovered,
        expanded,
        onHover: handlers.setHoveredRow,
        onClick: (cx) => {
          if (item.canDecideProduct) {
            handlers.openProductConfirm(item, "decide", item.proposal?.option_key ?? null, cx);
          } else if (item.canInlineReply && !isReplying) {
            handlers.openReply(item.fingerprint, cx, item.delivery === "uncertain", item.proposal?.suggested_answer ?? "");
          } else if (canFocus) {
            handlers.focusTerminal(item.terminal_id);
          }
        },
      })
        .child(
          v_flex().flex_1().min_w(0).gap(1)
            .child(
              h_flex().gap(6).items_center().min_w(0)
                .child(div().text_size(11.5).text_color(t.dim).flex_none().child(keyText))
                .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(oneLine(item.title, 110))),
            )
            .when(subParts.length > 0, (el) =>
              el.child(
                div().text_size(11).text_color(item.blockedTerminal ? t.blocked : t.dim).truncate().child(subParts.join(" · ")),
              ),
            ),
        )
        .when(!showActions, (row) =>
          row.child(
            h_flex().gap(7).flex_none().items_center()
              .child(div().text_size(11).text_color(t.dim).child(formatAge(item.observed_at, ui.nowMs)))
              .child(statusDot(dotColor)),
          ),
        )
        .when(showActions, (row) =>
          row.child(
            h_flex().gap(2).flex_none().items_center()
              .when(item.canDecideProduct && !isProductConfirming, (acts) =>
                acts
                  .child(
                    actionButton(
                      t,
                      `prod-decide-${item.fingerprint}`,
                      item.proposal ? "Valider" : "Décider",
                      busy,
                      (cx) => handlers.openProductConfirm(item, "decide", item.proposal?.option_key ?? null, cx),
                      true,
                    ),
                  )
                  .child(
                    actionButton(t, `prod-defer-${item.fingerprint}`, "Différer", busy, (cx) =>
                      handlers.openProductConfirm(item, "defer", null, cx),
                    ),
                  ),
              )
              .when(item.canInlineReply && !isReplying && item.delivery !== "sent" && item.delivery !== "uncertain", (acts) =>
                acts.child(
                  actionButton(
                    t,
                    `reply-${item.fingerprint}`,
                    item.proposal ? "Pré-remplir" : "Répondre",
                    busy,
                    (cx) => handlers.openReply(item.fingerprint, cx, false, item.proposal?.suggested_answer ?? ""),
                    true,
                  ),
                ),
              )
              .when(item.canInlineReply && !isReplying && item.delivery === "uncertain", (acts) =>
                acts.child(actionButton(t, `retry-${item.fingerprint}`, "Renvoyer", busy, (cx) => handlers.openReply(item.fingerprint, cx, true), true)),
              )
              .when(Boolean(item.terminal_id), (acts) =>
                acts
                  .when(canFocus, (liveActs) =>
                    liveActs
                      .child(actionButton(t, `focus-${item.fingerprint}`, "CLI", false, () => handlers.focusTerminal(item.terminal_id), item.blockedTerminal))
                      .child(actionButton(t, `peek-${item.fingerprint}`, "Aperçu", false, () => handlers.peekTerminal(item.terminal_id)))
                      .child(actionButton(t, `int-stop-${item.fingerprint}`, "Stop", busy, (cx) => handlers.interruptTerminal(item, cx))),
                  )
                  .child(
                    actionButton(
                      t,
                      `close-${item.fingerprint}`,
                      "Clore",
                      vm.hcDown || busy,
                      (cx) => handlers.closeRun(item.terminal_id, item.fingerprint, cx),
                      false,
                      vm.hcDown ? "Herdr Core indisponible" : null,
                    ),
                  ),
              ),
          ),
        ),
    )
    .when(Boolean(item.proposal), (el) => el.child(div().pl(10).pr(4).child(renderProposalBlock(t, item.proposal, ui.compact))))
    .when(item.canDecideProduct && (isProductConfirming || (item.product?.options?.length ?? 0) > 0), (el) =>
      el.child(renderProductDetails(t, item, ui, handlers)),
    )
    .when(isReplying && item.canInlineReply, (el) => {
      const isRetry = item.delivery === "uncertain";
      return el.child(
        drawerBox(t, `reply-box-${item.fingerprint}`, t.border)
          .child(Textarea.new(ui.replyInput).w_full().h(52).text_size(12).text_color(t.foreground))
          .child(
            h_flex().gap(6).items_center().justify_end()
              .child(actionButton(t, `cancel-reply-${item.fingerprint}`, "Annuler", busy, (cx) => handlers.cancelReply(cx)))
              .child(
                actionButton(
                  t,
                  `send-${item.fingerprint}`,
                  busy ? "Envoi…" : isRetry ? "Confirmer renvoi" : "Envoyer",
                  busy || draftEmpty,
                  (cx) => handlers.submitReply(item, isRetry, cx),
                  true,
                ),
              ),
          ),
      );
    });
}

function renderLostRunRow(t, vm, run, ui, handlers) {
  const rowId = `lost-${run.run_id}`;
  const hovered = ui.hoveredRow === rowId;
  const closing = ui.busyAction === `close:${run.run_id}`;
  const busy = Boolean(ui.busyAction);
  const showActions = hovered || closing;
  const closeReason = vm.hcDown
    ? "Herdr Core indisponible"
    : busy
      ? "Action en cours"
      : !run.terminal_id
        ? "Terminal inconnu"
        : null;
  const subParts = [
    run.repo ? shortRepo(run.repo) : null,
    run.terminal_id ?? null,
    run.kind ?? null,
    "Relançable",
  ].filter(Boolean);

  return flatRow(t, rowId, {
    hovered,
    expanded: closing,
    onHover: handlers.setHoveredRow,
    onClick: null,
  })
    .child(
      v_flex().flex_1().min_w(0).gap(1)
        .child(
          h_flex().gap(6).items_center().min_w(0)
            .when(Boolean(run.workTitle), (row) =>
              row
                .child(div().text_size(11.5).text_color(t.dim).flex_none().child(run.workKey))
                .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(oneLine(run.workTitle, 110))),
            )
            .when(!run.workTitle, (row) =>
              row.child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(run.workKey)),
            ),
        )
        .child(div().text_size(11).text_color(t.dim).truncate().child(subParts.join(" · "))),
    )
    .when(!showActions, (row) =>
      row.child(
        h_flex().gap(7).flex_none().items_center()
          .child(div().text_size(11).text_color(t.dim).child(formatAge(run.updated_at ?? run.started_at, ui.nowMs)))
          .child(statusDot(t.working, "Terminal disparu · Relançable")),
      ),
    )
    .when(showActions, (row) =>
      row.child(
        h_flex().gap(2).flex_none().items_center()
          .child(
            actionButton(
              t,
              `close-lost-${run.run_id}`,
              closing ? "Clôture…" : "Clore",
              Boolean(closeReason),
              (cx) => handlers.closeRun(run.terminal_id, run.run_id, cx),
              false,
              closeReason,
            ),
          ),
      ),
    );
}

export function renderArbitrerTab(t, vm, ui, handlers) {
  const { originFilter, foldedSections } = ui;
  const items = vm.interventions.filter((item) => originFilter === "all" || item.origin === originFilter);
  const sections = CATEGORY_ORDER.map((id) => ({
    ...CATEGORY_META[id],
    items: items.filter((item) => item.category === id),
  }));

  return v_flex()
    .gap(2)
    .child(
      h_flex().px(6).pb(4).gap(2).items_center()
        .child(chipButton(t, "flt-all", "Tous", originFilter === "all", (cx) => handlers.setOrigin("all", cx)))
        .child(chipButton(t, "flt-agent", "Agents", originFilter === "agent", (cx) => handlers.setOrigin("agent", cx)))
        .child(chipButton(t, "flt-product", "Produit", originFilter === "product", (cx) => handlers.setOrigin("product", cx)))
        .child(div().flex_1())
        .child(
          chipButton(
            t,
            "arb-toggle",
            vm.arbitrator.active_repos.length > 0 ? `⚡ Arbitre (${vm.arbitrator.active_repos.length})` : "⚡ Arbitre",
            ui.arbitrateDrawerOpen,
            (cx) => handlers.toggleArbitrateDrawer(cx),
          ),
        ),
    )
    .when(ui.arbitrateDrawerOpen, (el) => el.child(renderArbitratorDrawer(t, vm, ui, handlers)))
    .when(vm.lostRuns.length > 0, (el) =>
      el
        .child(sectionHeader(t, "sec-lost", "Terminaux disparus", vm.lostRuns.length, t.working))
        .children(vm.lostRuns.map((run) => renderLostRunRow(t, vm, run, ui, handlers))),
    )
    .children(
      sections
        .filter((section) => section.items.length > 0)
        .map((section) => {
          const folded = foldedSections.has(section.id);
          const tint = section.id === "external_wait" ? t.dim : section.id === "decision" ? t.accent : t.blocked;
          return v_flex()
            .gap(1)
            .child(
              sectionHeader(
                t,
                `sec-${section.id}`,
                section.label,
                section.items.length,
                tint,
                folded ? div().text_size(11).text_color(t.dim).child("▸") : null,
                (cx) => handlers.toggleSection(section.id, cx),
              ),
            )
            .when(!folded, (el) =>
              el.child(v_flex().gap(1).children(section.items.map((item) => renderInterventionItem(t, vm, item, ui, handlers)))),
            );
        }),
    )
    .when(items.length === 0 && vm.lostRuns.length === 0, (el) => el.child(emptyRow(t, "Aucun arbitrage en attente.")));
}

export function renderFileTab(t, vm, ui, handlers) {
  const { capacity, queue } = vm.state;
  const repoEntries = Object.entries(capacity?.repos ?? {});
  const maxActive = capacity?.max_active ?? 0;
  const busyCfg = ui.busyAction?.startsWith("cfg:");

  return v_flex()
    .gap(2)
    .child(
      sectionHeader(
        t,
        "sec-cap",
        "Capacité",
        null,
        t.dim,
        h_flex().gap(3).items_center()
          .child(div().text_size(11).text_color((capacity?.active ?? 0) >= maxActive ? t.working : t.dim).child(`${capacity?.active ?? 0}/${maxActive}`))
          .child(stepButton(t, "cap-mac-dec", "−", busyCfg || maxActive <= 0, (cx) => handlers.setConfig("max_active", Math.max(0, maxActive - 1), cx)))
          .child(stepButton(t, "cap-mac-inc", "+", busyCfg, (cx) => handlers.setConfig("max_active", maxActive + 1, cx))),
      ),
    )
    .children(
      repoEntries.map(([repo, cap]) =>
        h_flex()
          .id(`cap-repo-${repo}`).h(28).px(8).gap(6).rounded(7).items_center()
          .hover((s) => s.bg(t.hover))
          .child(
            h_flex().flex_1().min_w(0).gap(5).items_center()
              .child(div().text_size(12.5).text_color(t.foreground).truncate().child(shortRepo(repo)))
              .when(cap.public, (row) => row.child(div().text_size(11).text_color(t.dim).child("· public"))),
          )
          .child(
            div()
              .id(`auto-tkt-${repo}`).role("button").px(6).py(2).rounded(5).flex_none()
              .text_size(11).cursor_pointer()
              .text_color(cap.auto_tickets ? t.done : t.dim)
              .hover((s) => s.bg(t.raised).text_color(t.foreground))
              .tooltip("Activer ou désactiver le lancement auto des tickets")
              .on_click((_e, cx) => {
                if (!busyCfg) handlers.setConfig(`repo.${repo}.auto_tickets`, !cap.auto_tickets, cx);
              })
              .child(`Tickets ${cap.auto_tickets ? "ON" : "OFF"}`),
          )
          .child(
            div()
              .id(`auto-rev-${repo}`).role("button").px(6).py(2).rounded(5).flex_none()
              .text_size(11)
              .text_color(cap.public ? t.dim : cap.auto_review ? t.done : t.dim)
              .when(cap.public, (el) => el.opacity(0.45).tooltip("Auto-review verrouillé sur les dépôts publics"))
              .when(!cap.public, (el) =>
                el.cursor_pointer().hover((s) => s.bg(t.raised).text_color(t.foreground))
                  .tooltip("Activer ou désactiver l'auto-review des PR")
                  .on_click((_e, cx) => {
                    if (!busyCfg) handlers.setConfig(`repo.${repo}.auto_review`, !cap.auto_review, cx);
                  }),
              )
              .child(cap.public ? "PR" : `PR ${cap.auto_review ? "ON" : "OFF"}`),
          )
          .child(div().text_size(11).text_color(t.dim).child(`${cap.active}/${cap.max_active}`))
          .child(stepButton(t, `cap-${repo}-dec`, "−", busyCfg || cap.max_active <= 0, (cx) => handlers.setConfig(`repo.${repo}.max_active`, Math.max(0, cap.max_active - 1), cx)))
          .child(stepButton(t, `cap-${repo}-inc`, "+", busyCfg, (cx) => handlers.setConfig(`repo.${repo}.max_active`, cap.max_active + 1, cx))),
      ),
    )
    .child(hairline(t))
    .child(sectionHeader(t, "sec-queue", "File d'attente", queue.length))
    .when(queue.length === 0, (el) => el.child(emptyRow(t, "File vide.")))
    .children(
      queue.map((entry) => {
        const rowId = `q-${entry.rank}-${entry.work_id}`;
        const sourceKind = entry.kind === "review" ? "forge" : "tracker";
        const manualBlock = launchBlockReason(vm, { repo: entry.repo, sourceKind });
        const repoCap = capacity?.repos?.[entry.repo];
        const autoOff =
          entry.kind === "review"
            ? repoCap?.public
              ? "Auto-review verrouillé"
              : !repoCap?.auto_review
                ? "Auto-review OFF"
                : null
            : entry.kind === "ticket" && !repoCap?.auto_tickets
              ? "Auto-tickets OFF"
              : null;
        const statusText = manualBlock
          ? `Lancer désactivé : ${manualBlock}`
          : vm.state.paused
            ? "Auto en pause"
            : autoOff
              ? autoOff
              : !entry.launchable
                ? entry.wait_reason ?? "En attente"
                : "Prêt (auto)";
        const autoReady = !manualBlock && !vm.state.paused && !autoOff && entry.launchable;
        const hovered = ui.hoveredRow === rowId;
        const expanded = ui.drawer?.workId === entry.work_id;
        const showActions = hovered || expanded;

        return flatRow(t, rowId, {
          hovered,
          expanded,
          onHover: handlers.setHoveredRow,
          onClick: (cx) => {
            if (!manualBlock) handlers.openQueueLaunch(entry, manualBlock, cx);
          },
        })
          .child(div().text_size(11.5).text_color(entry.pinned ? t.accent : t.dim).flex_none().child(`${entry.rank}.`))
          .child(
            v_flex().flex_1().min_w(0).gap(1)
              .child(div().text_size(13).text_color(t.foreground).truncate().child(oneLine(entry.title, 110)))
              .child(
                div().text_size(11).text_color(manualBlock ? t.blocked : t.dim).truncate()
                  .child(`${shortRepo(entry.repo)} · ${statusText}`),
              ),
          )
          .when(!showActions, (row) =>
            row.child(statusDot(manualBlock ? t.blocked : autoReady ? t.done : t.dim, statusText)),
          )
          .when(showActions, (row) =>
            row.child(
              h_flex().gap(2).flex_none().items_center()
                .child(
                  actionButton(
                    t,
                    `pin-q-${entry.rank}`,
                    entry.pinned ? "↑ #1" : "↑",
                    busyCfg,
                    (cx) => handlers.togglePin(entry.work_id, !entry.pinned, cx),
                  ).tooltip(entry.pinned ? "Retirer de la priorité #1" : "Passer en #1"),
                )
                .child(
                  actionButton(
                    t,
                    `launch-q-${entry.rank}`,
                    "Lancer",
                    Boolean(manualBlock),
                    (cx) => handlers.openQueueLaunch(entry, manualBlock, cx),
                    !manualBlock,
                    manualBlock,
                  ),
                ),
            ),
          );
      }),
    );
}

export function renderTicketsTab(t, vm, ui, handlers) {
  const { tickets } = vm.state;
  const busyCfg = ui.busyAction?.startsWith("cfg:");

  const enriched = tickets.map((ticket) => {
    const down = isSourceDown(vm.state, ticket.repo, "tracker");
    const run = ticket.run_id ? vm.runs.get(ticket.run_id) : null;
    const lost = isLostRun(run, vm.liveIds, !vm.hcDown);
    const active = isRunActive(run, vm.liveIds, !vm.hcDown);
    const pinned = vm.pinnedIds.has(ticket.work_id);
    const blockReason = launchBlockReason(vm, { repo: ticket.repo, sourceKind: "tracker", blockedBy: ticket.blocked_by, activeRun: lost ? null : run });
    const canFix = Boolean(ticket.pr && (ticket.pr.ci === "fail" || ticket.pr.review === "changes-needed"));
    const fixReason = launchBlockReason(vm, { repo: ticket.repo, sourceKind: "forge", activeRun: lost ? null : run });
    return { ticket, down, run, lost, active, pinned, blockReason, canFix, fixReason };
  });

  const ready = enriched.filter((e) => e.ticket.state === "ready" && !e.down && !e.active);
  const running = enriched.filter((e) => e.active);
  const others = enriched.filter((e) => !e.active && (e.ticket.state !== "ready" || e.down));

  const drawRow = ({ ticket, down, run, lost, active, pinned, blockReason, canFix, fixReason }) => {
    const rowId = `tkt-${ticket.work_id}`;
    const hovered = ui.hoveredRow === rowId;
    const expanded = ui.drawer?.actionKey === `launch:${ticket.work_id}` || ui.drawer?.actionKey === `fix:${ticket.work_id}`;
    const showActions = hovered || expanded;
    const prCi = ticket.pr ? ciDotColor(t, ticket.pr.ci) : null;
    const subError =
      down
        ? "Source en erreur"
        : ticket.state === "ready" && !active && blockReason
          ? `Lancer désactivé : ${blockReason}`
          : canFix && fixReason
            ? `Relancer fix désactivé : ${fixReason}`
            : null;
    const subParts = [
      shortRepo(ticket.repo),
      ticket.priority,
      pinned && !active ? "↑ #1" : null,
      ticket.pr ? `PR #${ticket.pr.number} · ${prCi.label}` : null,
      ticket.pr?.review === "changes-needed" ? "Corrections demandées" : null,
      lost ? "Terminal disparu" : null,
      ticket.blocked_by.length > 0 ? `Bloqué (${ticket.blocked_by.length})` : null,
    ].filter(Boolean);
    const dot =
      down || ticket.state === "blocked" || Boolean(subError)
        ? statusDot(t.blocked, subError ?? "Bloqué")
        : active
          ? statusDot(t.working, "En cours")
          : lost
            ? statusDot(t.working, "Terminal disparu")
            : null;

    return flatRow(t, rowId, {
      hovered,
      expanded,
      onHover: handlers.setHoveredRow,
      onClick: (cx) => {
        if (active && run?.terminal_id && !vm.hcDown) {
          handlers.focusTerminal(run.terminal_id);
        } else if (ticket.state === "ready" && !active && !blockReason) {
          handlers.openTicketLaunch(ticket, blockReason, cx);
        } else if (canFix && !fixReason) {
          handlers.openFixLaunch(ticket, fixReason, cx);
        }
      },
    })
      .child(
        v_flex().flex_1().min_w(0).gap(1)
          .child(
            h_flex().gap(6).items_center().min_w(0)
              .child(div().text_size(11.5).text_color(t.dim).flex_none().child(ticket.key))
              .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(active ? t.muted : t.foreground).child(oneLine(ticket.title, 110))),
          )
          .child(
            div().text_size(11).text_color(subError ? t.blocked : t.dim).truncate()
              .child(subError ?? subParts.join(" · ")),
          ),
      )
      .when(!showActions, (row) =>
        row.child(
          h_flex().gap(7).flex_none().items_center()
            .child(div().text_size(11).text_color(t.dim).child(formatAge(ticket.updated_at, ui.nowMs)))
            .when(Boolean(dot), (r) => r.child(dot)),
        ),
      )
      .when(showActions, (row) =>
        row.child(
          h_flex().gap(2).flex_none().items_center()
            .when(ticket.state === "ready" && !active, (acts) =>
              acts
                .child(
                  actionButton(t, `pin-tkt-${ticket.work_id}`, pinned ? "↑ #1" : "↑", busyCfg, (cx) => handlers.togglePin(ticket.work_id, !pinned, cx))
                    .tooltip(pinned ? "Retirer de la priorité #1" : "Passer en #1"),
                )
                .child(
                  actionButton(
                    t,
                    `launch-tkt-${ticket.work_id}`,
                    "Lancer",
                    Boolean(blockReason),
                    (cx) => handlers.openTicketLaunch(ticket, blockReason, cx),
                    !blockReason,
                    blockReason,
                  ),
                ),
            )
            .when(canFix, (acts) =>
              acts.child(
                actionButton(
                  t,
                  `fix-tkt-${ticket.work_id}`,
                  "Fix",
                  Boolean(fixReason),
                  (cx) => handlers.openFixLaunch(ticket, fixReason, cx),
                  !fixReason,
                  fixReason,
                ),
              ),
            )
            .when(Boolean(run?.terminal_id && !vm.hcDown && !lost), (acts) =>
              acts
                .child(actionButton(t, `open-tkt-${ticket.work_id}`, "Terminal", false, () => handlers.focusTerminal(run.terminal_id)))
                .child(actionButton(t, `peek-tkt-${ticket.work_id}`, "Aperçu", false, () => handlers.peekTerminal(run.terminal_id)))
                .child(actionButton(t, `close-tkt-${ticket.work_id}`, "Clore", false, (cx) => handlers.closeRun(run.terminal_id, run.run_id, cx))),
            ),
        ),
      );
  };

  const toggleAll =
    others.length > 0
      ? div()
          .id("tkt-toggle-all").px(6).py(2).rounded(5).cursor_pointer()
          .text_size(11).text_color(ui.actionableOnly ? t.dim : t.foreground)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => handlers.setActionableOnly(!ui.actionableOnly, cx))
          .child(ui.actionableOnly ? `Tout voir (${tickets.length})` : "Masquer autres")
      : null;

  return v_flex()
    .gap(1)
    .child(sectionHeader(t, "sec-tkt-ready", "Prêts", ready.length, t.dim, toggleAll))
    .when(ready.length === 0, (el) => el.child(emptyRow(t, "Aucun ticket prêt.")))
    .children(ready.map(drawRow))
    .when(running.length > 0, (el) =>
      el
        .child(sectionHeader(t, "sec-tkt-running", "En cours", running.length, t.working))
        .children(running.map(drawRow)),
    )
    .when(!ui.actionableOnly && others.length > 0, (el) =>
      el
        .child(sectionHeader(t, "sec-tkt-others", "Autres", others.length, t.dim))
        .children(others.map(drawRow)),
    );
}

export function renderPrsTab(t, vm, ui, handlers) {
  const { reviews, capacity } = vm.state;

  const enriched = reviews.map((review) => {
    const down = isSourceDown(vm.state, review.repo, "forge");
    const repoCap = capacity?.repos?.[review.repo];
    const run = review.run_id ? vm.runs.get(review.run_id) : null;
    const lost = isLostRun(run, vm.liveIds, !vm.hcDown);
    const active = isRunActive(run, vm.liveIds, !vm.hcDown);
    const blockReason = launchBlockReason(vm, { repo: review.repo, sourceKind: "forge", activeRun: lost ? null : run });
    const actionable = isReviewActionable(review);
    return { review, down, repoCap, run, lost, active, blockReason, actionable };
  });

  const todo = enriched.filter((e) => e.actionable && !e.down && !e.active);
  const running = enriched.filter((e) => e.active);
  const others = enriched.filter((e) => !e.active && (!e.actionable || e.down));

  const drawRow = ({ review, down, repoCap, run, lost, active, blockReason, actionable }) => {
    const rowId = `pr-${review.work_id}`;
    const hovered = ui.hoveredRow === rowId;
    const expanded = ui.drawer?.actionKey === `launch:${review.work_id}`;
    const showActions = hovered || expanded;
    const ci = ciDotColor(t, review.ci);
    const verdict = verdictText(t, review.verdict, review.head_sha);
    const subError =
      down
        ? "Source en erreur"
        : actionable && !active && blockReason
          ? `Relire désactivé : ${blockReason}`
          : null;
    const subParts = [
      shortRepo(review.repo),
      review.author,
      shortSha(review.head_sha),
      review.is_draft ? "Brouillon" : null,
      repoCap?.public ? "public" : null,
      verdict ? verdict.label : null,
      lost ? "Terminal disparu" : null,
    ].filter(Boolean);
    const dot =
      down || Boolean(subError) || review.ci === "fail"
        ? statusDot(t.blocked, subError ?? ci.label)
        : active
          ? statusDot(t.working, "En cours")
          : statusDot(ci.color, ci.label);

    return flatRow(t, rowId, {
      hovered,
      expanded,
      onHover: handlers.setHoveredRow,
      onClick: (cx) => {
        if (active && run?.terminal_id && !vm.hcDown) {
          handlers.focusTerminal(run.terminal_id);
        } else if (actionable && !active && !blockReason) {
          handlers.openReviewLaunch(review, blockReason, cx);
        }
      },
    })
      .child(
        v_flex().flex_1().min_w(0).gap(1)
          .child(
            h_flex().gap(6).items_center().min_w(0)
              .child(div().text_size(11.5).text_color(t.dim).flex_none().child(`#${review.number}`))
              .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(active ? t.muted : t.foreground).child(oneLine(review.title, 110))),
          )
          .child(
            div().text_size(11).text_color(subError ? t.blocked : verdict?.color ?? t.dim).truncate()
              .child(subError ?? subParts.join(" · ")),
          ),
      )
      .when(!showActions, (row) =>
        row.child(
          h_flex().gap(7).flex_none().items_center()
            .child(div().text_size(11).text_color(t.dim).child(formatAge(review.updated_at, ui.nowMs)))
            .child(dot),
        ),
      )
      .when(showActions, (row) =>
        row.child(
          h_flex().gap(2).flex_none().items_center()
            .when(actionable && !active, (acts) =>
              acts.child(
                actionButton(
                  t,
                  `launch-pr-${review.work_id}`,
                  "Relire",
                  Boolean(blockReason),
                  (cx) => handlers.openReviewLaunch(review, blockReason, cx),
                  !blockReason,
                  blockReason,
                ),
              ),
            )
            .when(Boolean(run?.terminal_id && !vm.hcDown && !lost), (acts) =>
              acts
                .child(actionButton(t, `open-pr-${review.work_id}`, "Terminal", false, () => handlers.focusTerminal(run.terminal_id)))
                .child(actionButton(t, `peek-pr-${review.work_id}`, "Aperçu", false, () => handlers.peekTerminal(run.terminal_id)))
                .child(actionButton(t, `close-pr-${review.work_id}`, "Clore", false, (cx) => handlers.closeRun(run.terminal_id, run.run_id, cx))),
            ),
        ),
      );
  };

  const toggleAll =
    others.length > 0
      ? div()
          .id("pr-toggle-all").px(6).py(2).rounded(5).cursor_pointer()
          .text_size(11).text_color(ui.actionableOnly ? t.dim : t.foreground)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => handlers.setActionableOnly(!ui.actionableOnly, cx))
          .child(ui.actionableOnly ? `Tout voir (${reviews.length})` : "Masquer autres")
      : null;

  return v_flex()
    .gap(1)
    .child(sectionHeader(t, "sec-pr-todo", "À relire", todo.length, t.dim, toggleAll))
    .when(todo.length === 0, (el) => el.child(emptyRow(t, "Aucune PR à relire.")))
    .children(todo.map(drawRow))
    .when(running.length > 0, (el) =>
      el
        .child(sectionHeader(t, "sec-pr-running", "En cours", running.length, t.working))
        .children(running.map(drawRow)),
    )
    .when(!ui.actionableOnly && others.length > 0, (el) =>
      el
        .child(sectionHeader(t, "sec-pr-others", "Autres", others.length, t.dim))
        .children(others.map(drawRow)),
    );
}
