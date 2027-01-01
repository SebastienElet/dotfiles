import { div, svg } from "gpui-kit";
import { Textarea, h_flex, v_flex } from "gpui-base";
import {
  CATEGORY_META,
  CATEGORY_ORDER,
  SOURCE_ICONS,
  TEMPLATES,
  arbitrateBlockReason,
  cleanText,
  closeActionBlockReason,
  effectiveTicketPr,
  extractProductContext,
  findActiveRun,
  findLinkedTicketForPr,
  fixLaunchBlockReason,
  formatAge,
  formatBodyText,
  formatInterventionTitle,
  hasDatedSource,
  isLostRun,
  isPrFixable,
  isRedundantRunBody,
  isReviewActionable,
  isRunActive,
  isSourceDown,
  myPrFixLaunchBlockReason,
  oneLine,
  prFixReasons,
  resolveQueueLaunch,
  reviewLaunchBlockReason,
  shortRepo,
  shortSha,
  ticketLaunchBlockReason,
} from "./model.js";

export function iconFor(t, key, color = t.dim, size = 13) {
  return svg(SOURCE_ICONS[key] ?? SOURCE_ICONS.hc).size(size).flex_none().text_color(color);
}

export function badge(t, label, color, bg = null) {
  return div()
    .px(6).py(1).rounded(4).flex_none()
    .text_size(10.5).font_medium()
    .text_color(color).bg(bg ?? `${color}1c`)
    .child(label);
}

function pill(t, label, textColor = t.muted, bg = t.raised) {
  return div()
    .px(6).py(1).rounded(4).flex_none()
    .text_size(10.5).font_medium()
    .text_color(textColor).bg(bg)
    .child(label);
}

function statusDot(color, tip = null) {
  const el = div().size(6).rounded(3).flex_none().bg(color);
  return tip ? el.tooltip(tip) : el;
}

function drawerBox(t, id, borderColor = t.border) {
  return v_flex().id(id).p(12).gap(8).rounded(8).bg(t.popover).border_1().border_color(borderColor);
}

function groupCard(t, children) {
  return v_flex()
    .rounded(8).bg(t.surface).border_1().border_color(t.border).overflow_hidden()
    .children(
      children.map((child, idx) =>
        idx === 0 ? child : div().border_t_1().border_color(t.border).child(child),
      ),
    );
}

function emptyRow(t, text) {
  return div().px(10).py(12).text_size(12).text_color(t.dim).child(text);
}

export function chipButton(t, id, label, active, onClick) {
  return div()
    .id(id).px(8).py(3).rounded(5).flex_none()
    .text_size(11).font_medium().cursor_pointer()
    .when(active, (el) => el.bg(t.selected).text_color(t.foreground))
    .when(!active, (el) => el.text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)))
    .on_click((_e, cx) => onClick(cx))
    .child(label);
}

export function actionButton(t, id, label, disabled, onClick, primary = false, disabledReason = null) {
  let el = div()
    .id(id).role("button").h(24).px(8).rounded(5).flex().items_center().justify_center().flex_none()
    .border_1().text_size(11.5).font_medium();
  if (disabled) {
    el = el.border_color(t.border).text_color(t.dim).opacity(0.45);
    if (disabledReason) el = el.tooltip(disabledReason);
  } else if (primary) {
    el = el.bg(t.solid).border_color(t.solid).text_color(t.solid_foreground).cursor_pointer().hover((s) => s.opacity(0.88));
  } else {
    el = el.bg(t.surface).border_color(t.border).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.raised).border_color(t.input).text_color(t.foreground));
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
    .id(id).role("button").size(22).flex().items_center().justify_center().rounded(5).flex_none()
    .text_size(12).text_color(disabled ? t.dim : t.muted);
  if (!disabled && onClick) {
    el = el.cursor_pointer().hover((s) => s.bg(t.raised).text_color(t.foreground)).on_click((_e, cx) => {
      cx.stop_propagation();
      onClick(cx);
    });
  } else {
    el = el.opacity(0.4);
  }
  return el.child(label);
}

function sectionHeader(t, id, label, count = null, dotColor = null, right = null, onClick = null) {
  let el = h_flex()
    .id(id).px(2).pt(8).pb(4).gap(6).flex_none().items_center()
    .text_size(11).font_medium();
  if (onClick) {
    el = el.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => onClick(cx));
  }
  if (dotColor) {
    el = el.child(div().size(5).rounded(3).flex_none().bg(dotColor));
  }
  el = el.child(div().text_color(t.muted).child(label));
  if (count !== null) {
    el = el.child(div().text_color(t.dim).child(String(count)));
  }
  el = el.child(div().flex_1());
  if (right) el = el.child(right);
  return el;
}

function listRow(t, id, { hovered, expanded, onHover, onClick, tooltip = null }) {
  const rowBg = expanded ? t.selected : hovered ? t.hover : t.surface;
  let el = h_flex()
    .id(id).relative().px(12).py(9).gap(10).items_center().bg(rowBg)
    .when(Boolean(onClick), (r) => r.cursor_pointer())
    .on_hover((on, cx) => onHover(id, on, cx));
  if (tooltip) el = el.tooltip(tooltip);
  if (onClick) {
    el = el.on_click((_e, cx) => onClick(cx));
  }
  return el;
}

function hoverActionsOverlay(bg, right = 10) {
  return h_flex().absolute().right(right).top(0).bottom(0).pl(12).gap(4).items_center().bg(bg);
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
    .id(id).px(10).py(7).gap(8).rounded(8).items_center()
    .bg(t.surface).border_1().border_color(`${tone}55`)
    .child(badge(t, tag, tone))
    .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.foreground).child(message));
  if (onDismiss) {
    el = el.child(
      div()
        .id(`${id}-dismiss`).px(5).py(1).rounded(4).cursor_pointer()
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
        .id("banner-sources").p(10).gap(5).rounded(8)
        .bg(t.surface).border_1().border_color(`${t.blocked}55`)
        .child(div().font_medium().text_size(11.5).text_color(t.blocked).child(title))
        .children(
          vm.failedSources.slice(0, 4).map((src) =>
            h_flex().gap(6).items_center()
              .child(iconFor(t, src.iconKey, t.blocked, 11))
              .child(
                div().flex_1().min_w(0).text_size(11).text_color(t.muted)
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
  return drawerBox(t, "launch-drawer", t.input)
    .child(
      h_flex().gap(6).items_center()
        .child(div().text_size(12).font_medium().text_color(t.foreground).truncate().flex_1().child(`${drawer.kind} · ${shortRepo(drawer.repo)}`))
        .child(actionButton(t, "drawer-cancel", "Fermer", busy, (cx) => handlers.closeDrawer(cx))),
    )
    .child(div().text_size(12).text_color(t.muted).child(cleanText(drawer.title)))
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
      v_flex().p(9).gap(5).rounded(6).bg(t.background).border_1().border_color(t.border)
        .child(
          h_flex().items_center().justify_between()
            .child(div().text_size(10.5).text_color(t.dim).truncate().child(drawer.promptPath))
            .child(actionButton(t, "drawer-edit-prompt", "Éditer", false, () => handlers.editPrompt(drawer.promptPath))),
        )
        .child(div().text_size(11.5).line_height(1.4).text_color(t.muted).child(drawer.preview)),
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

function renderProposalBlock(t, proposal) {
  const sources = (proposal.sources ?? [])
    .filter((src) => src?.label && src?.date)
    .map((src) => `${src.label} (${src.date})`)
    .join(" · ");
  return v_flex()
    .p(9).gap(4).rounded(6).bg(t.background).border_1().border_color(t.border)
    .child(
      h_flex().gap(6).flex_wrap().items_center()
        .child(div().text_size(11).font_medium().text_color(t.foreground).child("Proposition arbitre"))
        .when(Boolean(proposal.option_key), (row) => row.child(pill(t, `Option ${proposal.option_key}`, t.foreground, t.raised)))
        .when(Boolean(sources), (row) => row.child(div().text_size(10.5).text_color(t.dim).child(cleanText(sources)))),
    )
    .when(Boolean(proposal.rationale), (el) =>
      el.child(div().text_size(11.5).line_height(1.4).text_color(t.muted).child(cleanText(proposal.rationale))),
    )
    .when(Boolean(proposal.suggested_answer), (el) =>
      el.child(div().text_size(11.5).line_height(1.4).text_color(t.foreground).child(`Brouillon : ${cleanText(proposal.suggested_answer)}`)),
    );
}

function renderProductConfirmDrawer(t, item, confirm, ui, handlers, busy) {
  const product = item.product;
  const noteEmpty = ui.replyDraft.trim().length === 0;
  return drawerBox(t, `prod-drawer-${item.fingerprint}`, t.input)
    .child(
      div().font_medium().text_size(12).text_color(t.foreground).child(
        confirm.action === "defer"
          ? `Reporter ${product.id} dans inbox.md`
          : `Décider ${product.id}${confirm.optionKey ? ` · Option ${confirm.optionKey}` : ""} dans inbox.md`,
      ),
    )
    .child(Textarea.new(ui.replyInput).w_full().h(56).text_size(12).text_color(t.foreground))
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
    );
}

function renderProductCard(t, item, ui, handlers) {
  const rowId = `int-${item.fingerprint}`;
  const product = item.product;
  const options = product?.options ?? [];
  const unlocks = product?.unlocks ?? [];
  const affects = product?.affects ?? [];
  const confirm = item.canDecideProduct && ui.productConfirm?.fp === item.fingerprint ? ui.productConfirm : null;
  const hovered = ui.hoveredRow === rowId;
  const expanded = Boolean(confirm);
  const busy = ui.busyAction === `product:${item.fingerprint}`;
  const keyText = product?.id ?? "inbox";
  const titleText = formatInterventionTitle(item, keyText);
  const contextText = extractProductContext(item.body);

  const showCardActions = hovered && item.canDecideProduct && !expanded;

  return v_flex()
    .id(rowId)
    .p(12).gap(9).rounded(8).bg(t.surface)
    .border_1().border_color(expanded ? t.input : t.border)
    .on_hover((on, cx) => handlers.setHoveredRow(rowId, on, cx))
    .child(
      h_flex().relative().h(24).gap(6).items_center()
        .child(pill(t, keyText, t.foreground, t.raised))
        .when(Boolean(product?.project), (row) =>
          row.child(div().text_size(11.5).text_color(t.muted).child(product.project)),
        )
        .when(unlocks.length > 0, (row) =>
          row.child(
            div()
              .px(6).py(1).rounded(4).flex_none()
              .text_size(10.5).text_color(t.muted)
              .border_1().border_color(t.border)
              .child(`Débloque ${unlocks.join(", ")}`),
          ),
        )
        .when(unlocks.length === 0 && affects.length > 0, (row) =>
          row.child(
            div()
              .px(6).py(1).rounded(4).flex_none()
              .text_size(10.5).text_color(t.muted)
              .border_1().border_color(t.border)
              .child(`Impacte ${affects.join(", ")}`),
          ),
        )
        .child(div().flex_1())
        .child(
          div()
            .text_size(11).text_color(t.dim).flex_none()
            .when(showCardActions, (el) => el.opacity(0))
            .child(formatAge(item.observed_at, ui.nowMs)),
        )
        .when(showCardActions, (row) =>
          row.child(
            hoverActionsOverlay(t.surface, 0)
              .child(
                actionButton(
                  t,
                  `prod-defer-${item.fingerprint}`,
                  "Différer",
                  busy,
                  (cx) => handlers.openProductConfirm(item, "defer", null, cx),
                ),
              )
              .child(
                actionButton(
                  t,
                  `prod-decide-${item.fingerprint}`,
                  item.proposal ? "Valider" : "Décider",
                  busy,
                  (cx) => handlers.openProductConfirm(item, "decide", item.proposal?.option_key ?? null, cx),
                  true,
                ),
              ),
          ),
        ),
    )
    .child(
      v_flex().gap(4)
        .child(
          div()
            .text_size(13.5).line_height(1.38).font_medium().text_color(t.foreground)
            .child(titleText),
        )
        .when(Boolean(contextText), (el) =>
          el.child(
            div()
              .text_size(11.5).line_height(1.4).text_color(t.muted)
              .child(contextText),
          ),
        ),
    )
    .when(Boolean(item.proposal), (el) => el.child(renderProposalBlock(t, item.proposal)))
    .when(options.length > 0, (el) =>
      el.child(
        v_flex().gap(6).children(
          options.map((opt) => {
            const selected = confirm?.action === "decide" && confirm?.optionKey === opt.key;
            const canSelectOption = item.canDecideProduct && confirm?.action !== "defer" && !selected;
            const datedRec = hasDatedSource(opt);
            const label = cleanText(opt.label).replace(/`/g, "");
            return h_flex()
              .id(`opt-${item.fingerprint}-${opt.key}`)
              .px(10).py(8).gap(10).rounded(6).items_start()
              .bg(selected ? t.selected : t.background)
              .border_1().border_color(selected ? t.foreground : t.border)
              .when(canSelectOption, (row) =>
                row
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover).border_color(t.input))
                  .on_click((_e, cx) => handlers.selectProductOption(item, opt.key, cx)),
              )
              .child(
                div()
                  .size(20).mt(1).rounded(4).flex().items_center().justify_center().flex_none()
                  .text_size(11).font_medium()
                  .bg(selected ? t.solid : t.raised)
                  .text_color(selected ? t.solid_foreground : t.muted)
                  .child(opt.key),
              )
              .child(
                v_flex().flex_1().min_w(0).gap(4)
                  .when(datedRec, (col) =>
                    col.child(
                      h_flex().gap(5).items_center()
                        .child(div().size(5).rounded(3).flex_none().bg(t.done))
                        .child(
                          div()
                            .text_size(10.5).font_medium().text_color(t.muted)
                            .tooltip(`Source datée du ${opt.source_date}`)
                            .child(`Recommandé · ${opt.source_date}`),
                        ),
                    ),
                  )
                  .child(
                    div()
                      .text_size(12).line_height(1.42)
                      .text_color(selected || datedRec ? t.foreground : t.muted)
                      .child(label),
                  ),
              );
          }),
        ),
      ),
    )
    .when(Boolean(confirm), (el) => el.child(renderProductConfirmDrawer(t, item, confirm, ui, handlers, busy)));
}

function renderArbitratorDrawer(t, vm, ui, handlers) {
  if (!ui.arbitrateDrawerOpen) return null;
  const repo = ui.arbitrateRepo;
  const blockReason = arbitrateBlockReason(vm, repo);
  const busy = ui.busyAction === "arbitrate";
  return drawerBox(t, "arbitrator-bar", t.input)
    .child(
      h_flex().gap(6).items_center().justify_between()
        .child(div().font_medium().text_size(12).text_color(t.foreground).child("Arbitre · par dépôt"))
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
      panel.child(div().text_size(11).line_height(1.4).text_color(t.blocked).child(`Avec validation désactivé : ${blockReason}`)),
    )
    .child(
      v_flex().gap(3).p(8).rounded(6).bg(t.background).border_1().border_color(t.border)
        .child(div().text_size(10.5).text_color(t.dim).child("Full auto verrouillé — prérequis P0 :"))
        .children(
          vm.arbitrator.full_auto_blockers.map((blocker) =>
            div().text_size(10.5).line_height(1.4).text_color(t.muted).child(`• ${blocker}`),
          ),
        ),
    );
}

function renderAgentInterventionRow(t, vm, item, ui, handlers) {
  const rowId = `int-${item.fingerprint}`;
  const canFocus = Boolean(item.terminal_id && !vm.hcDown && !item.terminalMissing);
  const isReplying = ui.replyingFp === item.fingerprint;
  const isResuming = ui.busyAction === `resume:${item.fingerprint}`;
  const isClosing = ui.busyAction === `close:${item.fingerprint}`;
  const hovered = ui.hoveredRow === rowId;
  const expanded = isReplying || isResuming || isClosing;
  const anyBusy = Boolean(ui.busyAction);
  const actionBusyReason = anyBusy ? "Action en cours" : null;
  const closeReason = closeActionBlockReason(vm, ui.busyAction);
  const draftEmpty = ui.replyDraft.trim().length === 0;
  const keyText = item.terminal_id ?? "hc";
  const titleText = formatInterventionTitle(item, keyText);
  const bodyText = isRedundantRunBody(item) ? "" : formatBodyText(item.body);
  const showBody = bodyText.length > 0;
  const metaParts = [
    item.repo ? shortRepo(item.repo) : null,
    item.terminalMissing ? "Terminal disparu" : null,
    item.blockedTerminal ? "Blocage CLI" : null,
    item.delivery && item.delivery !== "none" ? `Remise : ${item.delivery}` : null,
  ].filter(Boolean);
  const dotColor =
    item.blockedTerminal || item.delivery === "uncertain" || item.delivery === "stale"
      ? t.blocked
      : item.terminalMissing
        ? t.working
        : t.dim;
  const canReplyNow = item.canInlineReply && !isReplying && item.delivery !== "sending";
  const canClickHeader = canReplyNow || canFocus;
  const hasActions = canReplyNow || Boolean(item.terminal_id);
  const showResumePrimary = !canReplyNow && !(canFocus && item.blockedTerminal) && !closeReason;
  const rowBg = expanded ? t.selected : hovered ? t.hover : t.surface;

  let resumeButton = actionButton(
    t,
    `resume-${item.fingerprint}`,
    isResuming ? "Reprise…" : "Reprendre",
    Boolean(closeReason),
    (cx) => handlers.closeRun(item.terminal_id, item.fingerprint, cx, "to_resume"),
    showResumePrimary,
    closeReason,
  );
  if (!closeReason) {
    resumeButton = resumeButton.tooltip("Fermer le terminal et rendre le ticket ré-enfilable (to_resume)");
  }

  let closeButton = actionButton(
    t,
    `close-${item.fingerprint}`,
    isClosing ? "Clôture…" : "Clore",
    Boolean(closeReason),
    (cx) => handlers.closeRun(item.terminal_id, item.fingerprint, cx, "abandoned"),
    false,
    closeReason,
  );
  if (!closeReason) {
    closeButton = closeButton.tooltip("Fermer le terminal et abandonner le run (abandoned)");
  }

  let headerRow = h_flex()
    .px(12)
    .pt(9)
    .pb(showBody || hasActions || Boolean(item.proposal) || isReplying ? 6 : 9)
    .gap(10)
    .items_center()
    .when(canClickHeader, (row) =>
      row.cursor_pointer().on_click((_e, cx) => {
        if (canReplyNow) {
          handlers.openReply(item.fingerprint, cx, item.delivery === "uncertain", item.proposal?.suggested_answer ?? "");
        } else if (canFocus) {
          handlers.focusTerminal(item.terminal_id);
        }
      }),
    )
    .child(
      v_flex().flex_1().min_w(0).gap(3)
        .child(
          h_flex().gap(7).items_center().min_w(0)
            .child(pill(t, keyText, t.muted, t.raised))
            .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().text_color(t.foreground).child(titleText)),
        )
        .when(metaParts.length > 0, (el) =>
          el.child(
            div().text_size(11.5).text_color(item.blockedTerminal ? t.blocked : t.dim).truncate().child(metaParts.join(" · ")),
          ),
        ),
    )
    .child(
      h_flex().gap(8).flex_none().items_center()
        .child(div().text_size(11).text_color(t.dim).child(formatAge(item.observed_at, ui.nowMs)))
        .child(statusDot(dotColor)),
    );
  if (!showBody && item.body) {
    headerRow = headerRow.tooltip(cleanText(item.body));
  }

  return v_flex()
    .id(rowId)
    .bg(rowBg)
    .on_hover((on, cx) => handlers.setHoveredRow(rowId, on, cx))
    .child(headerRow)
    .when(showBody, (el) =>
      el.child(
        div()
          .id(`body-${item.fingerprint}`)
          .w_full()
          .min_w(0)
          .px(12)
          .pb(hasActions || Boolean(item.proposal) || isReplying ? 8 : 10)
          .child(div().text_size(11.5).line_height(1.42).text_color(t.muted).child(bodyText)),
      ),
    )
    .when(Boolean(item.proposal), (el) =>
      el.child(div().px(12).pb(hasActions || isReplying ? 8 : 10).child(renderProposalBlock(t, item.proposal))),
    )
    .when(hasActions, (el) =>
      el.child(
        h_flex()
          .px(12)
          .pb(isReplying ? 8 : 10)
          .gap(5)
          .flex_wrap()
          .items_center()
          .when(canReplyNow && item.delivery !== "uncertain", (acts) =>
            acts.child(
              actionButton(
                t,
                `reply-${item.fingerprint}`,
                item.proposal ? "Pré-remplir" : "Répondre",
                anyBusy,
                (cx) => handlers.openReply(item.fingerprint, cx, false, item.proposal?.suggested_answer ?? ""),
                true,
                actionBusyReason,
              ),
            ),
          )
          .when(canReplyNow && item.delivery === "uncertain", (acts) =>
            acts.child(
              actionButton(
                t,
                `retry-${item.fingerprint}`,
                "Renvoyer",
                anyBusy,
                (cx) => handlers.openReply(item.fingerprint, cx, true),
                true,
                actionBusyReason,
              ),
            ),
          )
          .when(Boolean(item.terminal_id), (acts) =>
            acts
              .when(canFocus, (liveActs) =>
                liveActs
                  .child(actionButton(t, `focus-${item.fingerprint}`, "CLI", false, () => handlers.focusTerminal(item.terminal_id), item.blockedTerminal))
                  .child(actionButton(t, `peek-${item.fingerprint}`, "Aperçu", false, () => handlers.peekTerminal(item.terminal_id)))
                  .child(
                    actionButton(
                      t,
                      `int-stop-${item.fingerprint}`,
                      "Stop",
                      anyBusy,
                      (cx) => handlers.interruptTerminal(item, cx),
                      false,
                      actionBusyReason,
                    ),
                  ),
              )
              .child(resumeButton)
              .child(closeButton),
          ),
      ),
    )
    .when(isReplying && item.canInlineReply, (el) => {
      const isRetry = item.delivery === "uncertain";
      return el.child(
        div().px(12).pb(10).child(
          drawerBox(t, `reply-box-${item.fingerprint}`, t.input)
            .child(Textarea.new(ui.replyInput).w_full().h(56).text_size(12).text_color(t.foreground))
            .child(
              h_flex().gap(6).items_center().justify_end()
                .child(actionButton(t, `cancel-reply-${item.fingerprint}`, "Annuler", anyBusy, (cx) => handlers.cancelReply(cx), false, actionBusyReason))
                .child(
                  actionButton(
                    t,
                    `send-${item.fingerprint}`,
                    ui.busyAction === `reply:${item.fingerprint}` ? "Envoi…" : isRetry ? "Confirmer renvoi" : "Envoyer",
                    anyBusy || draftEmpty,
                    (cx) => handlers.submitReply(item, isRetry, cx),
                    true,
                    actionBusyReason,
                  ),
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

  const rowBg = closing ? t.selected : hovered ? t.hover : t.surface;

  return listRow(t, rowId, {
    hovered,
    expanded: closing,
    onHover: handlers.setHoveredRow,
    onClick: null,
    tooltip: `${run.work_id} · ${run.run_id}`,
  })
    .child(
      v_flex().flex_1().min_w(0).gap(3)
        .child(
          h_flex().gap(7).items_center().min_w(0)
            .when(Boolean(run.workTitle), (row) =>
              row
                .child(pill(t, run.workKey, t.muted, t.raised))
                .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().text_color(t.foreground).child(cleanText(run.workTitle))),
            )
            .when(!run.workTitle, (row) =>
              row.child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().text_color(t.foreground).child(run.workKey)),
            ),
        )
        .child(div().text_size(11.5).text_color(t.dim).truncate().child(subParts.join(" · "))),
    )
    .child(
      h_flex().gap(8).flex_none().items_center()
        .when(showActions, (el) => el.opacity(0))
        .child(div().text_size(11).text_color(t.dim).child(formatAge(run.updated_at ?? run.started_at, ui.nowMs)))
        .child(statusDot(t.working, "Terminal disparu · Relançable")),
    )
    .when(showActions, (row) =>
      row.child(
        hoverActionsOverlay(rowBg)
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
    .gap(6)
    .child(
      h_flex().pb(2).gap(8).items_center()
        .child(
          h_flex()
            .p(2).gap(2).rounded(7).bg(t.surface).border_1().border_color(t.border).items_center()
            .child(chipButton(t, "flt-all", "Tous", originFilter === "all", (cx) => handlers.setOrigin("all", cx)))
            .child(chipButton(t, "flt-agent", "Agents", originFilter === "agent", (cx) => handlers.setOrigin("agent", cx)))
            .child(chipButton(t, "flt-product", "Produit", originFilter === "product", (cx) => handlers.setOrigin("product", cx))),
        )
        .child(div().flex_1())
        .child(
          div()
            .id("arb-toggle").px(9).py(4).rounded(6).flex_none()
            .text_size(11).font_medium().cursor_pointer()
            .border_1().border_color(ui.arbitrateDrawerOpen ? t.input : t.border)
            .bg(ui.arbitrateDrawerOpen ? t.selected : t.surface)
            .text_color(ui.arbitrateDrawerOpen ? t.foreground : t.muted)
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => handlers.toggleArbitrateDrawer(cx))
            .child(vm.arbitrator.active_repos.length > 0 ? `Arbitre (${vm.arbitrator.active_repos.length})` : "Arbitre"),
        ),
    )
    .when(ui.arbitrateDrawerOpen, (el) => el.child(renderArbitratorDrawer(t, vm, ui, handlers)))
    .when(vm.lostRuns.length > 0, (el) =>
      el.child(
        v_flex()
          .child(sectionHeader(t, "sec-lost", "Terminaux disparus", vm.lostRuns.length, t.working))
          .child(groupCard(t, vm.lostRuns.map((run) => renderLostRunRow(t, vm, run, ui, handlers)))),
      ),
    )
    .children(
      sections
        .filter((section) => section.items.length > 0)
        .map((section) => {
          const folded = foldedSections.has(section.id);
          const dotColor =
            section.id === "human_action"
              ? t.blocked
              : section.id === "validation"
                ? t.working
                : null;
          const productItems = section.items.filter((item) => item.origin === "product");
          const agentItems = section.items.filter((item) => item.origin !== "product");
          return v_flex()
            .child(
              sectionHeader(
                t,
                `sec-${section.id}`,
                section.label,
                section.items.length,
                dotColor,
                folded ? div().text_size(11).text_color(t.dim).child("▸") : null,
                (cx) => handlers.toggleSection(section.id, cx),
              ),
            )
            .when(!folded, (el) =>
              el.child(
                v_flex()
                  .gap(8)
                  .children(productItems.map((item) => renderProductCard(t, item, ui, handlers)))
                  .when(agentItems.length > 0, (col) =>
                    col.child(
                      groupCard(
                        t,
                        agentItems.map((item) => renderAgentInterventionRow(t, vm, item, ui, handlers)),
                      ),
                    ),
                  ),
              ),
            );
        }),
    )
    .when(items.length === 0 && vm.lostRuns.length === 0, (el) => el.child(emptyRow(t, "Aucun arbitrage en attente.")));
}

export function renderFileTab(t, vm, ui, handlers) {
  const { capacity, queue } = vm.state;
  const repoEntries = Object.entries(capacity?.repos ?? {});
  const maxActive = capacity?.max_active ?? 0;
  const busyCfg = Boolean(ui.busyConfig);

  return v_flex()
    .gap(6)
    .child(
      v_flex()
        .child(
          sectionHeader(
            t,
            "sec-cap",
            "Capacité",
            null,
            null,
            h_flex().gap(4).items_center()
              .child(div().text_size(11).text_color((capacity?.active ?? 0) >= maxActive ? t.working : t.dim).child(`${capacity?.active ?? 0}/${maxActive}`))
              .child(stepButton(t, "cap-mac-dec", "−", busyCfg || maxActive <= 0, (cx) => handlers.setConfig("max_active", Math.max(0, maxActive - 1), cx)))
              .child(stepButton(t, "cap-mac-inc", "+", busyCfg, (cx) => handlers.setConfig("max_active", maxActive + 1, cx))),
          ),
        )
        .when(repoEntries.length > 0, (el) =>
          el.child(
            groupCard(
              t,
              repoEntries.map(([repo, cap]) => {
                const pendingTkt = ui.busyConfig === `cfg:repo.${repo}.auto_tickets`;
                const pendingRev = ui.busyConfig === `cfg:repo.${repo}.auto_review`;
                return h_flex()
                  .id(`cap-repo-${repo}`).h(34).px(12).gap(8).items_center()
                  .hover((s) => s.bg(t.hover))
                  .child(
                    h_flex().flex_1().min_w(0).gap(6).items_center()
                      .child(div().text_size(12.5).font_medium().text_color(t.foreground).truncate().child(shortRepo(repo)))
                      .when(cap.public, (row) => row.child(div().text_size(11).text_color(t.dim).child("public"))),
                  )
                  .child(
                    div()
                      .id(`auto-tkt-${repo}`).role("button").px(6).py(2).rounded(5).flex_none()
                      .text_size(11)
                      .text_color(pendingTkt ? t.working : cap.auto_tickets ? t.done : t.dim)
                      .when(busyCfg, (item) =>
                        item
                          .opacity(0.55)
                          .tooltip(pendingTkt ? "Confirmation en cours…" : "Modification de configuration en cours…"),
                      )
                      .when(!busyCfg, (item) =>
                        item
                          .cursor_pointer()
                          .hover((s) => s.bg(t.raised).text_color(t.foreground))
                          .tooltip("Activer ou désactiver le lancement auto des tickets")
                          .on_click((_e, cx) => handlers.setConfig(`repo.${repo}.auto_tickets`, !cap.auto_tickets, cx)),
                      )
                      .child(
                        pendingTkt
                          ? `Tickets ${cap.auto_tickets ? "ON…" : "OFF…"}`
                          : `Tickets ${cap.auto_tickets ? "ON" : "OFF"}`,
                      ),
                  )
                  .child(
                    div()
                      .id(`auto-rev-${repo}`).role("button").px(6).py(2).rounded(5).flex_none()
                      .text_size(11)
                      .text_color(cap.public ? t.dim : pendingRev ? t.working : cap.auto_review ? t.done : t.dim)
                      .when(cap.public, (item) => item.opacity(0.45).tooltip("Auto-review verrouillé sur les dépôts publics"))
                      .when(!cap.public && busyCfg, (item) =>
                        item
                          .opacity(0.55)
                          .tooltip(pendingRev ? "Confirmation en cours…" : "Modification de configuration en cours…"),
                      )
                      .when(!cap.public && !busyCfg, (item) =>
                        item
                          .cursor_pointer()
                          .hover((s) => s.bg(t.raised).text_color(t.foreground))
                          .tooltip("Activer ou désactiver l'auto-review des PR")
                          .on_click((_e, cx) => handlers.setConfig(`repo.${repo}.auto_review`, !cap.auto_review, cx)),
                      )
                      .child(
                        cap.public
                          ? "PR"
                          : pendingRev
                            ? `PR ${cap.auto_review ? "ON…" : "OFF…"}`
                            : `PR ${cap.auto_review ? "ON" : "OFF"}`,
                      ),
                  )
                  .child(
                    div()
                      .id(`auto-merge-${repo}`).role("button").px(6).py(2).rounded(5).flex_none()
                      .text_size(11)
                      .text_color(cap.forge === "bitbucket" ? t.dim : cap.auto_merge ? t.done : t.dim)
                      .when(cap.forge === "bitbucket", (item) =>
                        item.opacity(0.45).tooltip("Auto-merge indisponible sur Bitbucket"),
                      )
                      .when(cap.forge !== "bitbucket", (item) =>
                        item.cursor_pointer().hover((s) => s.bg(t.raised).text_color(t.foreground))
                          .tooltip("Activer ou désactiver le merge automatique des PR")
                          .on_click((_e, cx) => {
                            if (!busyCfg) handlers.setConfig(`repo.${repo}.auto_merge`, !cap.auto_merge, cx);
                          }),
                      )
                      .child(cap.forge === "bitbucket" ? "Merge" : `Merge ${cap.auto_merge ? "ON" : "OFF"}`),
                  )
                  .child(div().text_size(11).text_color(t.dim).child(`${cap.active}/${cap.max_active}`))
                  .child(stepButton(t, `cap-${repo}-dec`, "−", busyCfg || cap.max_active <= 0, (cx) => handlers.setConfig(`repo.${repo}.max_active`, Math.max(0, cap.max_active - 1), cx)))
                  .child(stepButton(t, `cap-${repo}-inc`, "+", busyCfg, (cx) => handlers.setConfig(`repo.${repo}.max_active`, cap.max_active + 1, cx)));
              }),
            ),
          ),
        ),
    )
    .child(
      v_flex()
        .child(sectionHeader(t, "sec-queue", "File d'attente", queue.length))
        .when(queue.length === 0, (el) => el.child(emptyRow(t, "File vide.")))
        .when(queue.length > 0, (el) =>
          el.child(
            groupCard(
              t,
              queue.map((entry) => {
                const rowId = `q-${entry.rank}-${entry.work_id}`;
                const resolved = resolveQueueLaunch(vm, entry);
                const manualBlock = resolved.blockReason;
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
                const pendingPin = ui.busyConfig === `cfg:pin:${entry.work_id}`;
                const statusText = manualBlock
                  ? `Lancer désactivé : ${manualBlock}`
                  : vm.state.paused
                    ? "Auto en pause"
                    : autoOff
                      ? autoOff
                      : !entry.launchable
                        ? entry.wait_reason === "Pause active" && ui.busyConfig === "cfg:paused"
                          ? "Confirmation en cours…"
                          : entry.wait_reason ?? "En attente"
                        : "Prêt (auto)";
                const autoReady = !manualBlock && !vm.state.paused && !autoOff && entry.launchable;
                const hovered = ui.hoveredRow === rowId;
                const expanded =
                  ui.drawer?.workId === entry.work_id ||
                  (resolved.kind === "fix" && Boolean(resolved.target) && ui.drawer?.actionKey === `fix:${resolved.target.work_id}`);
                const showActions = hovered || expanded;
                const rowBg = expanded ? t.selected : hovered ? t.hover : t.surface;

                return listRow(t, rowId, {
                  hovered,
                  expanded,
                  onHover: handlers.setHoveredRow,
                  onClick: (cx) => {
                    if (!manualBlock) handlers.openQueueLaunch(entry, cx);
                  },
                })
                  .child(div().text_size(11.5).text_color(entry.pinned ? t.foreground : t.dim).flex_none().child(`${entry.rank}.`))
                  .child(
                    v_flex().flex_1().min_w(0).gap(2)
                      .child(div().text_size(12.5).font_medium().text_color(t.foreground).truncate().child(cleanText(entry.title)))
                      .child(
                        div().text_size(11.5).text_color(manualBlock ? t.blocked : t.dim).truncate()
                          .child(`${shortRepo(entry.repo)} · ${statusText}`),
                      ),
                  )
                  .child(
                    h_flex().flex_none().items_center()
                      .when(showActions, (el) => el.opacity(0))
                      .child(statusDot(manualBlock ? t.blocked : autoReady ? t.done : t.dim, statusText)),
                  )
                  .when(showActions, (row) =>
                    row.child(
                      hoverActionsOverlay(rowBg)
                        .child(
                          actionButton(
                            t,
                            `pin-q-${entry.rank}`,
                            pendingPin ? (entry.pinned ? "↑ #1…" : "↑…") : entry.pinned ? "↑ #1" : "↑",
                            busyCfg,
                            (cx) => handlers.togglePin(entry.work_id, !entry.pinned, cx),
                          ).tooltip(
                            pendingPin
                              ? "Confirmation en cours…"
                              : busyCfg
                                ? "Modification de configuration en cours…"
                                : entry.pinned
                                  ? "Retirer de la priorité #1"
                                  : "Passer en #1",
                          ),
                        )
                        .child(
                          actionButton(
                            t,
                            `launch-q-${entry.rank}`,
                            "Lancer",
                            Boolean(manualBlock),
                            (cx) => handlers.openQueueLaunch(entry, cx),
                            !manualBlock,
                            manualBlock,
                          ),
                        ),
                    ),
                  );
              }),
            ),
          ),
        ),
    );
}

export function renderTicketsTab(t, vm, ui, handlers) {
  const { tickets } = vm.state;
  const busyCfg = Boolean(ui.busyConfig);

  const enriched = tickets.map((ticket) => {
    const down = isSourceDown(vm.state, ticket.repo, "tracker");
    const run = ticket.run_id ? vm.runs.get(ticket.run_id) : null;
    const lost = isLostRun(run, vm.liveIds, !vm.hcDown);
    const active = isRunActive(run, vm.liveIds, !vm.hcDown);
    const pinned = vm.pinnedIds.has(ticket.work_id);
    const blockReason = ticketLaunchBlockReason(vm, ticket);
    const effectivePr = effectiveTicketPr(vm.state, ticket);
    const fixReasons = prFixReasons(effectivePr);
    const canFix = fixReasons.length > 0;
    const fixReason = canFix ? fixLaunchBlockReason(vm, ticket) : null;
    return { ticket, effectivePr, down, run, lost, active, pinned, blockReason, fixReasons, canFix, fixReason };
  });

  const ready = enriched.filter((e) => e.ticket.state === "ready" && !e.down && !e.active);
  const running = enriched.filter((e) => e.active);
  const others = enriched.filter((e) => !e.active && (e.ticket.state !== "ready" || e.down));

  const drawRow = ({ ticket, effectivePr, down, run, lost, active, pinned, blockReason, fixReasons, canFix, fixReason }) => {
    const rowId = `tkt-${ticket.work_id}`;
    const hovered = ui.hoveredRow === rowId;
    const expanded = ui.drawer?.actionKey === `launch:${ticket.work_id}` || ui.drawer?.actionKey === `fix:${ticket.work_id}`;
    const showActions = hovered || expanded;
    const prCi = effectivePr ? ciDotColor(t, effectivePr.ci) : null;
    const extraFixReasons = fixReasons.filter((reason) => reason !== "CI ✕");
    const subError =
      down
        ? "Source en erreur"
        : ticket.state === "ready" && !active && blockReason
          ? `Lancer désactivé : ${blockReason}`
          : null;
    const fixDisabledLine = !subError && canFix && fixReason ? `Fix désactivé : ${fixReason}` : null;
    const subParts = [
      shortRepo(ticket.repo),
      ticket.priority,
      pinned && !active ? "↑ #1" : null,
      effectivePr ? `PR #${effectivePr.number} · ${prCi.label}` : null,
      ...extraFixReasons,
      lost ? "Terminal disparu" : null,
      ticket.blocked_by.length > 0 ? `Bloqué (${ticket.blocked_by.length})` : null,
    ].filter(Boolean);
    const subIsBlocked = Boolean(subError) || (canFix && !active);
    const dot = down
      ? statusDot(t.blocked, "Source en erreur")
      : active
        ? statusDot(t.working, canFix ? `En cours · ${fixReasons.join(" · ")}` : "En cours")
        : ticket.state === "blocked" || Boolean(subError) || canFix
          ? statusDot(t.blocked, subError ?? (fixDisabledLine ? `${fixReasons.join(" · ")} · ${fixDisabledLine}` : canFix ? fixReasons.join(" · ") : "Bloqué"))
          : lost
            ? statusDot(t.working, "Terminal disparu")
            : null;

    const rowBg = expanded ? t.selected : hovered ? t.hover : t.surface;
    const pendingPin = ui.busyConfig === `cfg:pin:${ticket.work_id}`;

    return listRow(t, rowId, {
      hovered,
      expanded,
      onHover: handlers.setHoveredRow,
      tooltip: canFix
        ? `${ticket.repo} · PR #${effectivePr.number} · ${fixReasons.join(" · ")}${fixReason ? ` · Fix désactivé : ${fixReason}` : ""}`
        : null,
      onClick: (cx) => {
        if (active && run?.terminal_id && !vm.hcDown) {
          handlers.focusTerminal(run.terminal_id);
        } else if (ticket.state === "ready" && !active && !blockReason) {
          handlers.openTicketLaunch(ticket, cx);
        } else if (canFix && !fixReason) {
          handlers.openFixLaunch(ticket, cx);
        }
      },
    })
      .child(
        v_flex().flex_1().min_w(0).gap(3)
          .child(
            h_flex().gap(7).items_center().min_w(0)
              .child(pill(t, ticket.key, t.muted, t.raised))
              .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().text_color(active ? t.muted : t.foreground).child(cleanText(ticket.title))),
          )
          .child(
            div().text_size(11.5).text_color(subIsBlocked ? t.blocked : t.dim).truncate()
              .child(subError ?? subParts.join(" · ")),
          )
          .when(Boolean(fixDisabledLine), (col) =>
            col.child(div().text_size(11).text_color(t.dim).truncate().child(fixDisabledLine)),
          ),
      )
      .child(
        h_flex().gap(8).flex_none().items_center()
          .when(showActions, (el) => el.opacity(0))
          .child(div().text_size(11).text_color(t.dim).child(formatAge(ticket.updated_at, ui.nowMs)))
          .when(Boolean(dot), (r) => r.child(dot)),
      )
      .when(showActions, (row) =>
        row.child(
          hoverActionsOverlay(rowBg)
            .when(ticket.state === "ready" && !active, (acts) =>
              acts
                .child(
                  actionButton(
                    t,
                    `pin-tkt-${ticket.work_id}`,
                    pendingPin ? (pinned ? "↑ #1…" : "↑…") : pinned ? "↑ #1" : "↑",
                    busyCfg,
                    (cx) => handlers.togglePin(ticket.work_id, !pinned, cx),
                  ).tooltip(
                    pendingPin
                      ? "Confirmation en cours…"
                      : busyCfg
                        ? "Modification de configuration en cours…"
                        : pinned
                          ? "Retirer de la priorité #1"
                          : "Passer en #1",
                  ),
                )
                .child(
                  actionButton(
                    t,
                    `launch-tkt-${ticket.work_id}`,
                    "Lancer",
                    Boolean(blockReason),
                    (cx) => handlers.openTicketLaunch(ticket, cx),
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
                  (cx) => handlers.openFixLaunch(ticket, cx),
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
    .gap(6)
    .child(
      v_flex()
        .child(sectionHeader(t, "sec-tkt-ready", "Prêts", ready.length, null, toggleAll))
        .when(ready.length === 0, (el) => el.child(emptyRow(t, "Aucun ticket prêt.")))
        .when(ready.length > 0, (el) => el.child(groupCard(t, ready.map(drawRow)))),
    )
    .when(running.length > 0, (el) =>
      el.child(
        v_flex()
          .child(sectionHeader(t, "sec-tkt-running", "En cours", running.length, t.working))
          .child(groupCard(t, running.map(drawRow))),
      ),
    )
    .when(!ui.actionableOnly && others.length > 0, (el) =>
      el.child(
        v_flex()
          .child(sectionHeader(t, "sec-tkt-others", "Autres", others.length, null))
          .child(groupCard(t, others.map(drawRow))),
      ),
    );
}

export function renderPrsTab(t, vm, ui, handlers) {
  const { reviews, capacity } = vm.state;
  const myPullRequests = vm.state.my_pull_requests ?? [];
  const autoMergedPullRequests = vm.state.auto_merged_pull_requests ?? [];

  const enrichedMyPrs = myPullRequests.map((pr) => {
    const down = isSourceDown(vm.state, pr.repo, "forge");
    const linkedTicket = findLinkedTicketForPr(vm.state, pr.work_id);
    const activeRun = findActiveRun(
      vm,
      [pr.work_id, linkedTicket?.work_id],
      pr.run_id ?? linkedTicket?.run_id ?? null,
    );
    const directRun =
      (pr.run_id ? vm.runs.get(pr.run_id) : null) ??
      (linkedTicket?.run_id ? vm.runs.get(linkedTicket.run_id) : null);
    const run = activeRun ?? directRun;
    const lost = isLostRun(run, vm.liveIds, !vm.hcDown);
    const active = Boolean(activeRun);
    const reasons = prFixReasons(pr);
    const fixable = isPrFixable(pr);
    const blockReason = fixable ? myPrFixLaunchBlockReason(vm, pr) : null;
    return { pr, down, run, lost, active, reasons, fixable, blockReason };
  });

  const enrichedReviews = reviews.map((review) => {
    const down = isSourceDown(vm.state, review.repo, "forge");
    const repoCap = capacity?.repos?.[review.repo];
    const activeRun = findActiveRun(vm, [review.work_id], review.run_id);
    const directRun = review.run_id ? vm.runs.get(review.run_id) : null;
    const run = activeRun ?? directRun;
    const lost = isLostRun(run, vm.liveIds, !vm.hcDown);
    const active = Boolean(activeRun);
    const blockReason = reviewLaunchBlockReason(vm, review);
    const actionable = isReviewActionable(review);
    return { review, down, repoCap, run, lost, active, blockReason, actionable };
  });

  const toFix = enrichedMyPrs.filter((e) => e.fixable);
  const runningMyPrs = enrichedMyPrs.filter((e) => !e.fixable && e.active);
  const otherMyPrs = enrichedMyPrs.filter((e) => !e.fixable && !e.active);

  const todo = enrichedReviews.filter((e) => e.actionable && !e.down && !e.active);
  const runningReviews = enrichedReviews.filter((e) => e.active);
  const otherReviews = enrichedReviews.filter((e) => !e.active && (!e.actionable || e.down));

  const drawMyPrRow = ({ pr, down, run, lost, active, reasons, fixable, blockReason }) => {
    const rowId = `fix-pr-${pr.work_id}`;
    const hovered = ui.hoveredRow === rowId;
    const expanded = ui.drawer?.actionKey === `fix:${pr.work_id}`;
    const showActions = hovered || expanded;
    const ci = ciDotColor(t, pr.ci);
    const reasonSummary = reasons.join(" · ");
    const reviewDecision = pr.review_decision ?? pr.review;
    const subText = fixable
      ? [
          shortRepo(pr.repo),
          reasonSummary,
          pr.is_draft ? "Brouillon" : null,
          lost ? "Terminal disparu" : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : [
          shortRepo(pr.repo),
          shortSha(pr.head_sha),
          pr.is_draft ? "Brouillon" : null,
          ci.label,
          reviewDecision === "approved" ? "Approuvée" : null,
          lost ? "Terminal disparu" : null,
          down ? "Source en erreur" : null,
        ]
          .filter(Boolean)
          .join(" · ");
    const fixDisabledLine = fixable && blockReason ? `Fix désactivé : ${blockReason}` : null;
    const dot = active
      ? statusDot(t.working, fixable ? `En cours · ${reasonSummary}` : "En cours")
      : fixable
        ? statusDot(t.blocked, blockReason ? `${reasonSummary} · ${blockReason}` : reasonSummary)
        : down
          ? statusDot(t.blocked, "Source en erreur")
          : statusDot(ci.color, ci.label);
    const rowBg = expanded ? t.selected : hovered ? t.hover : t.surface;
    const tooltip = fixable
      ? `${pr.repo} #${pr.number} (${shortSha(pr.head_sha)}) · ${reasonSummary}${blockReason ? ` · Fix désactivé : ${blockReason}` : ""}`
      : `${pr.repo} #${pr.number} (${shortSha(pr.head_sha)})`;

    return listRow(t, rowId, {
      hovered,
      expanded,
      onHover: handlers.setHoveredRow,
      tooltip,
      onClick: (cx) => {
        if (active && run?.terminal_id && !vm.hcDown) {
          handlers.focusTerminal(run.terminal_id);
        } else if (fixable && !blockReason) {
          handlers.openPrFixLaunch(pr, cx);
        }
      },
    })
      .child(
        v_flex().flex_1().min_w(0).gap(3)
          .child(
            h_flex().gap(7).items_center().min_w(0)
              .child(pill(t, `#${pr.number}`, t.muted, t.raised))
              .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().text_color(active ? t.muted : t.foreground).child(cleanText(pr.title))),
          )
          .child(
            div().text_size(11.5).text_color(fixable || down ? t.blocked : t.dim).truncate()
              .child(subText),
          )
          .when(Boolean(fixDisabledLine), (col) =>
            col.child(div().text_size(11).text_color(t.dim).truncate().child(fixDisabledLine)),
          ),
      )
      .child(
        h_flex().gap(8).flex_none().items_center()
          .when(showActions, (el) => el.opacity(0))
          .child(div().text_size(11).text_color(t.dim).child(formatAge(pr.updated_at, ui.nowMs)))
          .child(dot),
      )
      .when(showActions, (row) =>
        row.child(
          hoverActionsOverlay(rowBg)
            .when(fixable, (acts) =>
              acts.child(
                actionButton(
                  t,
                  `launch-fix-pr-${pr.work_id}`,
                  "Fix",
                  Boolean(blockReason),
                  (cx) => handlers.openPrFixLaunch(pr, cx),
                  !blockReason,
                  blockReason,
                ),
              ),
            )
            .when(Boolean(run?.terminal_id && !vm.hcDown && !lost), (acts) =>
              acts
                .child(actionButton(t, `open-fix-pr-${pr.work_id}`, "Terminal", false, () => handlers.focusTerminal(run.terminal_id)))
                .child(actionButton(t, `peek-fix-pr-${pr.work_id}`, "Aperçu", false, () => handlers.peekTerminal(run.terminal_id)))
                .child(actionButton(t, `close-fix-pr-${pr.work_id}`, "Clore", false, (cx) => handlers.closeRun(run.terminal_id, run.run_id, cx))),
            ),
        ),
      );
  };

  const drawReviewRow = ({ review, down, repoCap, run, lost, active, blockReason, actionable }) => {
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

    const rowBg = expanded ? t.selected : hovered ? t.hover : t.surface;

    return listRow(t, rowId, {
      hovered,
      expanded,
      onHover: handlers.setHoveredRow,
      onClick: (cx) => {
        if (active && run?.terminal_id && !vm.hcDown) {
          handlers.focusTerminal(run.terminal_id);
        } else if (actionable && !active && !blockReason) {
          handlers.openReviewLaunch(review, cx);
        }
      },
    })
      .child(
        v_flex().flex_1().min_w(0).gap(3)
          .child(
            h_flex().gap(7).items_center().min_w(0)
              .child(pill(t, `#${review.number}`, t.muted, t.raised))
              .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().text_color(active ? t.muted : t.foreground).child(cleanText(review.title))),
          )
          .child(
            div().text_size(11.5).text_color(subError ? t.blocked : verdict?.color ?? t.dim).truncate()
              .child(subError ?? subParts.join(" · ")),
          ),
      )
      .child(
        h_flex().gap(8).flex_none().items_center()
          .when(showActions, (el) => el.opacity(0))
          .child(div().text_size(11).text_color(t.dim).child(formatAge(review.updated_at, ui.nowMs)))
          .child(dot),
      )
      .when(showActions, (row) =>
        row.child(
          hoverActionsOverlay(rowBg)
            .when(actionable && !active, (acts) =>
              acts.child(
                actionButton(
                  t,
                  `launch-pr-${review.work_id}`,
                  "Relire",
                  Boolean(blockReason),
                  (cx) => handlers.openReviewLaunch(review, cx),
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

  const drawAutoMergedRow = (pr) => {
    const rowId = `auto-merged-pr-${pr.work_id}`;
    const hovered = ui.hoveredRow === rowId;
    const rowBg = hovered ? t.hover : t.surface;
    const tooltip = `${pr.repo} #${pr.number} · Fusionnée automatiquement · ${pr.url}`;
    return listRow(t, rowId, {
      hovered,
      expanded: false,
      onHover: handlers.setHoveredRow,
      tooltip,
      onClick: (cx) => handlers.openUrl(pr.url, cx),
    })
      .child(
        v_flex().flex_1().min_w(0).gap(3)
          .child(
            h_flex().gap(7).items_center().min_w(0)
              .child(pill(t, `#${pr.number}`, t.done, t.raised))
              .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_medium().text_color(t.foreground).child(cleanText(pr.title))),
          )
          .child(
            div().text_size(11.5).text_color(t.done).truncate()
              .child(`${shortRepo(pr.repo)} · Fusionnée automatiquement`),
          ),
      )
      .child(
        h_flex().gap(8).flex_none().items_center()
          .when(hovered, (el) => el.opacity(0))
          .child(div().text_size(11).text_color(t.dim).child(formatAge(pr.merged_at, ui.nowMs)))
          .child(statusDot(t.done, "Fusionnée automatiquement")),
      )
      .when(hovered, (row) =>
        row.child(
          hoverActionsOverlay(rowBg)
            .child(
              actionButton(
                t,
                `open-url-auto-merged-${pr.work_id}`,
                "Ouvrir",
                false,
                (cx) => handlers.openUrl(pr.url, cx),
                true,
                pr.url,
              ),
            ),
        ),
      );
  };

  const runningRows = [
    ...runningMyPrs.map(drawMyPrRow),
    ...runningReviews.map(drawReviewRow),
  ];
  const otherRows = [
    ...otherMyPrs.map(drawMyPrRow),
    ...otherReviews.map(drawReviewRow),
  ];
  const totalPrCount = reviews.length + myPullRequests.length;

  const toggleAll =
    otherRows.length > 0
      ? div()
          .id("pr-toggle-all").px(6).py(2).rounded(5).cursor_pointer()
          .text_size(11).text_color(ui.actionableOnly ? t.dim : t.foreground)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => handlers.setActionableOnly(!ui.actionableOnly, cx))
          .child(ui.actionableOnly ? `Tout voir (${totalPrCount})` : "Masquer autres")
      : null;

  return v_flex()
    .gap(6)
    .when(toFix.length > 0, (el) =>
      el.child(
        v_flex()
          .child(sectionHeader(t, "sec-pr-fix", "À corriger", toFix.length, t.blocked, toggleAll))
          .child(groupCard(t, toFix.map(drawMyPrRow))),
      ),
    )
    .child(
      v_flex()
        .child(sectionHeader(t, "sec-pr-todo", "À relire", todo.length, null, toFix.length === 0 ? toggleAll : null))
        .when(todo.length === 0, (el) => el.child(emptyRow(t, "Aucune PR à relire.")))
        .when(todo.length > 0, (el) => el.child(groupCard(t, todo.map(drawReviewRow)))),
    )
    .when(runningRows.length > 0, (el) =>
      el.child(
        v_flex()
          .child(sectionHeader(t, "sec-pr-running", "En cours", runningRows.length, t.working))
          .child(groupCard(t, runningRows)),
      ),
    )
    .when(autoMergedPullRequests.length > 0, (el) =>
      el.child(
        v_flex()
          .child(sectionHeader(t, "sec-pr-auto-merged", "Fusionnées automatiquement", autoMergedPullRequests.length, t.done))
          .child(groupCard(t, autoMergedPullRequests.map(drawAutoMergedRow))),
      ),
    )
    .when(!ui.actionableOnly && otherRows.length > 0, (el) =>
      el.child(
        v_flex()
          .child(sectionHeader(t, "sec-pr-others", "Autres", otherRows.length, null))
          .child(groupCard(t, otherRows)),
      ),
    );
}
