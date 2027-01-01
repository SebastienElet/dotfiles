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

export function iconFor(t, key, color = t.muted, size = 13) {
  return svg(SOURCE_ICONS[key] ?? SOURCE_ICONS.hc).size(size).flex_none().text_color(color);
}

export function badge(t, label, color, bg = null) {
  return div()
    .px(6).py(2).rounded(5).flex_none()
    .text_size(10.5).font_semibold()
    .text_color(color).bg(bg ?? `${color}22`)
    .child(label);
}

function card(t, id, borderColor = t.border) {
  return v_flex().id(id).p(9).gap(5).rounded(8).bg(t.surface).border_1().border_color(borderColor);
}

function emptyBox(t, text) {
  return div().p(12).rounded(8).bg(t.surface).border_1().border_color(t.border)
    .text_size(11.5).text_color(t.muted).child(text);
}

export function chipButton(t, id, label, active, onClick) {
  return div()
    .id(id).px(8).py(3).rounded(6).flex_none()
    .text_size(11).font_semibold().cursor_pointer()
    .bg(active ? t.selected : t.surface).border_1().border_color(active ? t.accent : t.border)
    .text_color(active ? t.foreground : t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => onClick(cx))
    .child(label);
}

export function actionButton(t, id, label, disabled, onClick, primary = false, disabledReason = null) {
  const bg = disabled ? t.surface : primary ? t.solid : t.raised;
  const fg = disabled ? t.dim : primary ? t.solid_foreground : t.foreground;
  let el = div()
    .id(id).role("button").px(8).py(4).rounded(6).flex_none()
    .text_size(11).font_semibold()
    .bg(bg).border_1().border_color(disabled ? t.border : primary ? t.solid : t.border)
    .text_color(fg).child(label);
  if (disabled && disabledReason) {
    el = el.tooltip(disabledReason);
  }
  if (!disabled && onClick) {
    el = el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => onClick(cx));
  }
  return el;
}

function stepButton(t, id, label, disabled, onClick) {
  return actionButton(t, id, label, disabled, onClick, false);
}

function ciTone(t, ci) {
  if (ci === "pass") return { label: "CI ✓", color: t.done };
  if (ci === "fail") return { label: "CI ✕", color: t.blocked };
  if (ci === "pending") return { label: "CI …", color: t.working };
  if (ci === "none") return { label: "CI —", color: t.dim };
  return { label: "CI ?", color: t.muted };
}

function verdictTone(t, verdict, headSha) {
  if (!verdict) return null;
  const stale = verdict.sha !== headSha;
  const prefix = stale ? "SHA obsolète · " : "";
  if (verdict.value === "changes-needed") return { label: `${prefix}Corrections demandées`, color: t.blocked };
  if (verdict.value === "approved") {
    return { label: stale ? "Approuvée (ancien SHA)" : "Approuvée", color: stale ? t.working : t.done };
  }
  return { label: `${prefix}Commentée`, color: t.working };
}

export function sourceChip(t, iconKey, label, status, nowMs) {
  const ok = status?.ok !== false;
  const color = ok ? t.done : t.blocked;
  return h_flex()
    .px(6).py(2).gap(4).rounded(5).flex_none().items_center()
    .bg(t.surface).border_1().border_color(ok ? t.border : `${t.blocked}66`)
    .child(iconFor(t, iconKey, color, 11))
    .child(div().text_size(10.5).text_color(ok ? t.muted : t.blocked).child(label))
    .child(div().text_size(10).text_color(t.dim).child(formatAge(status?.observed_at, nowMs)));
}

function noticeBanner(t, id, tone, tag, message, onDismiss = null) {
  let el = h_flex()
    .id(id).px(9).py(6).gap(6).rounded(7).items_center()
    .bg(`${tone}1a`).border_1().border_color(`${tone}55`)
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
  if (vm.state.paused) {
    banners.push(noticeBanner(t, "banner-paused", t.working, "PAUSE", "Auto en pause — lancements manuels disponibles."));
  }
  if (vm.stale) {
    banners.push(noticeBanner(t, "banner-stale", t.working, "OBSOLÈTE", `État daté de ${vm.ageLabel} (> 15 min). Actualisez avant d'agir.`));
  }
  if (vm.failedSources.length > 0) {
    const title = vm.hcDown
      ? "Herdr Core indisponible — actions terminaux désactivées"
      : `Source en erreur (${vm.failedSources.length}) — isolée aux candidats concernés`;
    banners.push(
      v_flex()
        .id("banner-sources").p(9).gap(4).rounded(7)
        .bg(`${t.blocked}16`).border_1().border_color(`${t.blocked}55`)
        .child(div().font_semibold().text_size(11.5).text_color(t.blocked).child(title))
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
  return card(t, "launch-drawer", t.accent)
    .child(
      h_flex().gap(6).items_center().justify_between()
        .child(div().font_semibold().text_size(12).text_color(t.foreground).child(`Lancer (${drawer.kind}) · ${shortRepo(drawer.repo)}`))
        .child(actionButton(t, "drawer-cancel", "Fermer", busy, (cx) => handlers.closeDrawer(cx))),
    )
    .child(div().text_size(11.5).text_color(t.muted).child(oneLine(drawer.title, 110)))
    .child(
      h_flex().gap(6).flex_wrap().items_center()
        .child(div().text_size(11).text_color(t.dim).child("Profil :"))
        .children(
          TEMPLATES.map((tpl) =>
            chipButton(t, `tpl-${tpl}`, tpl, drawer.template === tpl, (cx) => handlers.setDrawerTemplate(tpl, cx)),
          ),
        ),
    )
    .child(
      v_flex().p(8).gap(4).rounded(6).bg(t.chrome).border_1().border_color(t.border)
        .child(
          h_flex().items_center().justify_between()
            .child(div().text_size(10.5).font_semibold().text_color(t.dim).child(`Prompt résolu (${drawer.promptPath})`))
            .child(actionButton(t, "drawer-edit-prompt", "Éditer", false, () => handlers.editPrompt(drawer.promptPath))),
        )
        .child(div().text_size(11).text_color(t.foreground).child(drawer.preview)),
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
            busy ? "Lancement…" : "Confirmer le lancement",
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
    .p(7).gap(4).rounded(6).bg(t.chrome).border_1().border_color(`${t.accent}55`)
    .child(
      h_flex().gap(6).flex_wrap().items_center()
        .child(badge(t, "⚡ Proposition arbitre", t.accent))
        .when(Boolean(proposal.option_key), (row) => row.child(badge(t, `Option ${proposal.option_key}`, t.accent)))
        .when(Boolean(sources), (row) => row.child(div().text_size(10).text_color(t.dim).child(oneLine(sources, 70)))),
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
    .gap(5)
    .when(unlocks.length > 0 || affects.length > 0, (el) =>
      el.child(
        h_flex().gap(5).flex_wrap().items_center()
          .when(unlocks.length > 0, (row) => row.child(badge(t, `Débloque : ${unlocks.join(", ")}`, t.done)))
          .when(affects.length > 0 && unlocks.length === 0, (row) => row.child(badge(t, `Impacte : ${affects.join(", ")}`, t.working))),
      ),
    )
    .when(options.length > 0, (el) =>
      el.child(
        v_flex().gap(4).children(
          options.map((opt) => {
            const selected = confirm?.optionKey === opt.key;
            const datedRec = hasDatedSource(opt);
            return h_flex()
              .id(`opt-${item.fingerprint}-${opt.key}`)
              .px(7).py(4).gap(6).rounded(6).items_center().cursor_pointer()
              .bg(selected ? t.selected : t.chrome).border_1().border_color(selected ? t.accent : t.border)
              .hover((s) => s.bg(selected ? t.selected : t.hover))
              .on_click((_e, cx) => handlers.openProductConfirm(item, "decide", opt.key, cx))
              .child(badge(t, opt.key, selected ? t.accent : t.muted))
              .child(div().flex_1().min_w(0).text_size(11).text_color(t.foreground).child(oneLine(opt.label, ui.compact ? 58 : 108)))
              .when(datedRec, (row) => row.child(badge(t, `recommandé · ${opt.source_date}`, t.accent)));
          }),
        ),
      ),
    )
    .when(Boolean(confirm), (el) =>
      el.child(
        v_flex().gap(6).p(7).rounded(6).bg(t.chrome).border_1().border_color(t.accent)
          .child(
            div().font_semibold().text_size(11).text_color(t.foreground).child(
              confirm.action === "defer"
                ? `Confirmer le report de ${product.id} (inbox.md)`
                : `Confirmer la décision ${product.id}${confirm.optionKey ? ` · Option ${confirm.optionKey}` : ""} (inbox.md)`,
            ),
          )
          .child(Textarea.new(ui.replyInput).w_full().h(52).text_size(12).text_color(t.foreground))
          .child(
            h_flex().gap(6).items_center()
              .child(
                actionButton(
                  t,
                  `prod-confirm-${item.fingerprint}`,
                  busy ? "Écriture…" : confirm.action === "defer" ? "Confirmer report" : "Confirmer décision",
                  busy || noteEmpty,
                  (cx) => handlers.submitProductDecision(item, cx),
                  true,
                ),
              )
              .child(actionButton(t, `prod-cancel-${item.fingerprint}`, "Annuler", busy, (cx) => handlers.cancelProductConfirm(cx))),
          ),
      ),
    );
}

function renderArbitratorPanel(t, vm, ui, handlers) {
  const repo = ui.arbitrateRepo;
  const blockReason = arbitrateBlockReason(vm, repo);
  const busy = ui.busyAction === "arbitrate";
  const open = ui.arbitrateDrawerOpen;
  return card(t, "arbitrator-bar", open ? t.accent : t.border)
    .child(
      h_flex().gap(6).flex_wrap().items_center().justify_between()
        .child(
          h_flex().gap(6).items_center()
            .child(div().font_semibold().text_size(11.5).text_color(t.accent).child("⚡ Arbitre · par dépôt"))
            .when(vm.arbitrator.active_repos.length > 0, (row) =>
              row.child(badge(t, `Actif (${vm.arbitrator.active_repos.length})`, t.working)),
            ),
        )
        .child(
          actionButton(
            t,
            "arb-toggle",
            open ? "Fermer" : "Préparer un batch",
            false,
            (cx) => handlers.toggleArbitrateDrawer(cx),
            !open,
          ),
        ),
    )
    .when(open, (el) =>
      el
        .child(
          h_flex().gap(5).flex_wrap().items_center()
            .child(div().text_size(11).text_color(t.dim).child("Dépôt (cloisonné) :"))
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
          panel.child(div().text_size(10.5).text_color(t.blocked).child(`Avec validation désactivé : ${blockReason}`)),
        )
        .child(
          v_flex().gap(2).p(6).rounded(6).bg(t.chrome).border_1().border_color(t.border)
            .child(div().text_size(10.5).font_semibold().text_color(t.dim).child("Full auto verrouillé — prérequis P0 :"))
            .children(
              vm.arbitrator.full_auto_blockers.map((blocker) =>
                div().text_size(10.5).text_color(t.muted).child(`• ${blocker}`),
              ),
            ),
        ),
    );
}

function renderInterventionCard(t, vm, item, ui, handlers) {
  const canFocus = Boolean(item.terminal_id && !vm.hcDown && !item.terminalMissing);
  const isReplying = ui.replyingFp === item.fingerprint;
  const busy =
    ui.busyAction === `reply:${item.fingerprint}` ||
    ui.busyAction === `close:${item.fingerprint}` ||
    ui.busyAction === `product:${item.fingerprint}`;
  const draftEmpty = ui.replyDraft.trim().length === 0;
  const deliveryColor =
    item.delivery === "applied" ? t.done : item.delivery === "uncertain" || item.delivery === "stale" ? t.blocked : t.working;

  return card(t, `int-${item.fingerprint}`, item.terminalMissing ? `${t.working}66` : t.border)
    .child(
      h_flex().gap(6).items_center()
        .child(iconFor(t, item.origin === "product" ? "inbox" : "hc", t.muted, 12))
        .when(Boolean(item.product?.id), (row) => row.child(badge(t, item.product.id, t.accent)))
        .child(div().flex_1().min_w(0).font_semibold().text_size(12).text_color(t.foreground).child(oneLine(item.title, ui.compact ? 70 : 120)))
        .when(Boolean(item.repo), (row) => row.child(badge(t, shortRepo(item.repo), t.muted)))
        .when(!item.repo && Boolean(item.product?.project), (row) => row.child(badge(t, item.product.project, t.muted))),
    )
    .when(Boolean(item.body), (el) => el.child(div().text_size(11.5).text_color(t.muted).child(oneLine(item.body, ui.compact ? 110 : 200))))
    .when(Boolean(item.proposal), (el) => el.child(renderProposalBlock(t, item.proposal, ui.compact)))
    .when(item.canDecideProduct, (el) => el.child(renderProductDetails(t, item, ui, handlers)))
    .when(isReplying && item.canInlineReply, (el) => {
      const isRetry = item.delivery === "uncertain";
      return el.child(
        v_flex().gap(6).p(7).rounded(6).bg(t.chrome).border_1().border_color(t.border)
          .child(Textarea.new(ui.replyInput).w_full().h(52).text_size(12).text_color(t.foreground))
          .child(
            h_flex().gap(6).items_center()
              .child(
                actionButton(
                  t,
                  `send-${item.fingerprint}`,
                  busy ? "Envoi…" : isRetry ? "Confirmer renvoi" : "Envoyer",
                  busy || draftEmpty,
                  (cx) => handlers.submitReply(item, isRetry, cx),
                  true,
                ),
              )
              .child(actionButton(t, `cancel-reply-${item.fingerprint}`, "Annuler", busy, (cx) => handlers.cancelReply(cx))),
          ),
      );
    })
    .child(
      h_flex().gap(6).flex_wrap().items_center()
        .when(item.terminalMissing, (row) => row.child(badge(t, "Terminal disparu après redémarrage", t.working)))
        .when(item.blockedTerminal, (row) => row.child(badge(t, "Permission / blocage → CLI", t.blocked)))
        .when(item.delivery && item.delivery !== "none", (row) => row.child(badge(t, `Remise : ${item.delivery}`, deliveryColor)))
        .child(div().text_size(10.5).text_color(t.dim).child(formatAge(item.observed_at, ui.nowMs)))
        .child(div().flex_1())
        .when(item.canDecideProduct && ui.productConfirm?.fp !== item.fingerprint, (row) =>
          row
            .child(
              actionButton(
                t,
                `prod-decide-${item.fingerprint}`,
                item.proposal ? "Valider proposition" : "Décider",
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
        .when(item.canInlineReply && !isReplying && item.delivery !== "sent" && item.delivery !== "uncertain", (row) =>
          row.child(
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
        .when(item.canInlineReply && !isReplying && item.delivery === "uncertain", (row) =>
          row.child(actionButton(t, `retry-${item.fingerprint}`, "Confirmer renvoi", busy, (cx) => handlers.openReply(item.fingerprint, cx, true))),
        )
        .when(Boolean(item.terminal_id), (row) =>
          row
            .child(actionButton(t, `focus-${item.fingerprint}`, "Rejoindre la CLI", !canFocus, () => handlers.focusTerminal(item.terminal_id), item.blockedTerminal))
            .child(actionButton(t, `peek-${item.fingerprint}`, "Aperçu", !canFocus, () => handlers.peekTerminal(item.terminal_id)))
            .child(actionButton(t, `int-stop-${item.fingerprint}`, "Interrompre", !canFocus || busy, (cx) => handlers.interruptTerminal(item, cx)))
            .child(actionButton(t, `close-${item.fingerprint}`, "Clore", vm.hcDown || busy, (cx) => handlers.closeRun(item.terminal_id, item.fingerprint, cx), false, vm.hcDown ? "Herdr Core indisponible" : null)),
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
    .gap(8)
    .child(renderArbitratorPanel(t, vm, ui, handlers))
    .child(
      h_flex().gap(6).flex_wrap().items_center()
        .child(chipButton(t, "flt-all", "Tous", originFilter === "all", (cx) => handlers.setOrigin("all", cx)))
        .child(chipButton(t, "flt-agent", "Agents", originFilter === "agent", (cx) => handlers.setOrigin("agent", cx)))
        .child(chipButton(t, "flt-product", "Produit", originFilter === "product", (cx) => handlers.setOrigin("product", cx)))
        .child(div().flex_1())
        .child(sourceChip(t, "inbox", "inbox.md", vm.inboxSource, ui.nowMs)),
    )
    .when(vm.lostRuns.length > 0, (el) =>
      el.child(
        card(t, "lost-terminals", `${t.working}66`)
          .child(
            h_flex().gap(6).items_center()
              .child(iconFor(t, "hc", t.working, 13))
              .child(div().font_semibold().text_size(11.5).text_color(t.working).child(`Terminal disparu après redémarrage (${vm.lostRuns.length})`)),
          )
          .children(
            vm.lostRuns.map((run) =>
              h_flex().id(`lost-${run.run_id}`).gap(6).items_center().justify_between()
                .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.foreground).child(`${shortRepo(run.repo)} · ${run.work_id} (${run.kind})`))
                .child(badge(t, "Relançable", t.working)),
            ),
          ),
      ),
    )
    .children(
      sections.map((section) => {
        const folded = foldedSections.has(section.id);
        const count = section.items.length;
        const tint = section.id === "external_wait" ? t.muted : count > 0 ? (section.id === "decision" ? t.accent : t.blocked) : t.dim;
        return v_flex().gap(6)
          .child(
            h_flex().id(`sec-${section.id}`).h(26).px(6).gap(6).items_center().rounded(6).cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => handlers.toggleSection(section.id, cx))
              .child(div().text_size(11).text_color(t.dim).child(folded ? "▸" : "▾"))
              .child(div().text_size(11.5).font_semibold().text_color(tint).child(section.label))
              .child(div().text_size(11).text_color(t.dim).child(String(count))),
          )
          .when(!folded && count > 0, (el) =>
            el.child(v_flex().gap(6).children(section.items.map((item) => renderInterventionCard(t, vm, item, ui, handlers)))),
          );
      }),
    )
    .when(items.length === 0 && vm.lostRuns.length === 0, (el) => el.child(emptyBox(t, "Aucun arbitrage en attente sur ce Mac.")));
}

export function renderFileTab(t, vm, ui, handlers) {
  const { capacity, queue } = vm.state;
  const repoEntries = Object.entries(capacity?.repos ?? {});
  const maxActive = capacity?.max_active ?? 0;
  const busyCfg = ui.busyAction?.startsWith("cfg:");

  return v_flex()
    .gap(8)
    .child(
      card(t, "file-capacity")
        .child(
          h_flex().gap(6).flex_wrap().items_center().justify_between()
            .child(div().font_semibold().text_size(11.5).text_color(t.foreground).child("Capacité · ce Mac"))
            .child(
              h_flex().gap(4).items_center()
                .child(badge(t, `${capacity?.active ?? 0} / ${maxActive} actifs`, (capacity?.active ?? 0) >= maxActive ? t.working : t.done))
                .child(stepButton(t, "cap-mac-dec", "−", busyCfg || maxActive <= 0, (cx) => handlers.setConfig("max_active", Math.max(0, maxActive - 1), cx)))
                .child(stepButton(t, "cap-mac-inc", "+", busyCfg, (cx) => handlers.setConfig("max_active", maxActive + 1, cx)))
                .child(
                  actionButton(
                    t,
                    "toggle-pause",
                    vm.state.paused ? "Auto : en pause" : "Auto : actif",
                    busyCfg,
                    (cx) => handlers.setConfig("paused", !vm.state.paused, cx),
                    false,
                  ),
                ),
            ),
        )
        .children(
          repoEntries.map(([repo, cap]) =>
            h_flex().gap(6).items_center().justify_between()
              .child(
                h_flex().gap(5).items_center().min_w(0)
                  .child(div().text_size(11.5).text_color(t.foreground).text_ellipsis().child(shortRepo(repo)))
                  .when(cap.public, (row) => row.child(badge(t, "public", t.muted))),
              )
              .child(
                h_flex().gap(4).flex_none().items_center()
                  .child(div().text_size(11).text_color(t.muted).child(`${cap.active}/${cap.max_active}`))
                  .child(stepButton(t, `cap-${repo}-dec`, "−", busyCfg || cap.max_active <= 0, (cx) => handlers.setConfig(`repo.${repo}.max_active`, Math.max(0, cap.max_active - 1), cx)))
                  .child(stepButton(t, `cap-${repo}-inc`, "+", busyCfg, (cx) => handlers.setConfig(`repo.${repo}.max_active`, cap.max_active + 1, cx))),
              ),
          ),
        ),
    )
    .when(queue.length === 0, (el) => el.child(emptyBox(t, "File vide.")))
    .children(
      queue.map((entry) => {
        const sourceKind = entry.kind === "review" ? "forge" : "tracker";
        const manualBlock = launchBlockReason(vm, { repo: entry.repo, sourceKind });
        const statusText = manualBlock
          ? `Lancer désactivé : ${manualBlock}`
          : vm.state.paused
            ? "Auto en pause · lancement manuel prêt"
            : !entry.launchable
              ? `${entry.wait_reason ?? "En attente"} · lancement manuel prêt`
              : "Prêt à lancer";
        const statusColor = manualBlock ? t.blocked : entry.launchable ? t.done : t.muted;
        return card(t, `q-${entry.rank}-${entry.work_id}`, entry.pinned ? t.accent : t.border)
          .child(
            h_flex().gap(6).items_center()
              .child(badge(t, `${entry.rank}.`, entry.pinned ? t.accent : t.muted))
              .child(badge(t, entry.kind === "review" ? "PR" : entry.kind === "fix" ? "Fix" : "Ticket", t.muted))
              .child(div().flex_1().min_w(0).font_semibold().text_size(12).text_color(t.foreground).child(oneLine(entry.title, ui.compact ? 64 : 110))),
          )
          .child(
            h_flex().gap(6).flex_wrap().items_center()
              .child(div().text_size(11).text_color(t.muted).child(shortRepo(entry.repo)))
              .when(entry.pinned, (row) => row.child(badge(t, "↑ #1", t.accent)))
              .child(div().text_size(11).text_color(statusColor).child(oneLine(statusText, 72)))
              .child(div().flex_1())
              .child(
                actionButton(
                  t,
                  `pin-q-${entry.rank}`,
                  entry.pinned ? "Retirer #1" : "↑ Passer en #1",
                  busyCfg,
                  (cx) => handlers.togglePin(entry.work_id, !entry.pinned, cx),
                ),
              )
              .child(
                actionButton(
                  t,
                  `launch-q-${entry.rank}`,
                  "Lancer maintenant",
                  Boolean(manualBlock),
                  (cx) => handlers.openQueueLaunch(entry, manualBlock, cx),
                  !manualBlock,
                  manualBlock,
                ),
              ),
          );
      }),
    );
}

export function renderTicketsTab(t, vm, ui, handlers) {
  const { tickets, capacity } = vm.state;
  const busyCfg = ui.busyAction?.startsWith("cfg:");
  const visible = ui.actionableOnly
    ? tickets.filter((ticket) => {
        const run = ticket.run_id ? vm.runs.get(ticket.run_id) : null;
        return (
          ticket.state === "ready" &&
          !isSourceDown(vm.state, ticket.repo, "tracker") &&
          !isRunActive(run, vm.liveIds, !vm.hcDown)
        );
      })
    : tickets;

  return v_flex()
    .gap(8)
    .child(renderArbitratorPanel(t, vm, ui, handlers))
    .child(
      h_flex().gap(6).flex_wrap().items_center()
        .child(chipButton(t, "tkt-ready", `Prêts (${vm.counts.tickets})`, ui.actionableOnly, (cx) => handlers.setActionableOnly(true, cx)))
        .child(chipButton(t, "tkt-all", `Tous (${tickets.length})`, !ui.actionableOnly, (cx) => handlers.setActionableOnly(false, cx)))
        .child(div().flex_1())
        .children(
          Object.entries(capacity?.repos ?? {}).map(([repo, cap]) =>
            actionButton(
              t,
              `auto-tkt-${repo}`,
              `${shortRepo(repo)} Auto-tickets : ${cap.auto_tickets ? "ON" : "OFF"}`,
              busyCfg,
              (cx) => handlers.setConfig(`repo.${repo}.auto_tickets`, !cap.auto_tickets, cx),
              cap.auto_tickets,
            ),
          ),
        ),
    )
    .when(visible.length === 0, (el) => el.child(emptyBox(t, ui.actionableOnly ? "Aucun ticket prêt à lancer." : "Aucun ticket collecté.")))
    .children(
      visible.map((ticket) => {
        const down = isSourceDown(vm.state, ticket.repo, "tracker");
        const run = ticket.run_id ? vm.runs.get(ticket.run_id) : null;
        const lost = isLostRun(run, vm.liveIds, !vm.hcDown);
        const active = isRunActive(run, vm.liveIds, !vm.hcDown);
        const pinned = vm.pinnedIds.has(ticket.work_id);
        const blockReason = launchBlockReason(vm, { repo: ticket.repo, sourceKind: "tracker", blockedBy: ticket.blocked_by, activeRun: lost ? null : run });
        const canFix = Boolean(ticket.pr && (ticket.pr.ci === "fail" || ticket.pr.review === "changes-needed"));
        const fixReason = launchBlockReason(vm, { repo: ticket.repo, sourceKind: "forge", activeRun: lost ? null : run });
        const stateColor = active ? t.working : ticket.state === "ready" ? t.done : ticket.state === "started" ? t.working : ticket.state === "blocked" ? t.blocked : t.muted;
        const prCi = ticket.pr ? ciTone(t, ticket.pr.ci) : null;

        return card(t, `tkt-${ticket.work_id}`, down ? `${t.blocked}55` : t.border)
          .child(
            h_flex().gap(6).items_center()
              .child(iconFor(t, ticket.tracker, down ? t.blocked : t.muted, 13))
              .child(div().text_size(11).font_semibold().text_color(t.accent).child(ticket.key))
              .when(Boolean(ticket.priority), (row) => row.child(badge(t, ticket.priority, ticket.priority === "P0" ? t.blocked : t.working)))
              .child(div().text_size(11).text_color(t.muted).child(shortRepo(ticket.repo)))
              .when(pinned && !active, (row) => row.child(badge(t, "↑ #1", t.accent)))
              .child(div().flex_1())
              .child(badge(t, down ? "Source en erreur" : active ? "En cours" : ticket.state, down ? t.blocked : stateColor)),
          )
          .child(div().text_size(12).font_semibold().text_color(t.foreground).child(oneLine(ticket.title, ui.compact ? 72 : 128)))
          .when(Boolean(blockReason) && ticket.state === "ready" && !active, (el) =>
            el.child(div().text_size(10.5).text_color(t.blocked).child(`Lancer désactivé : ${blockReason}`)),
          )
          .when(Boolean(fixReason) && canFix, (el) =>
            el.child(div().text_size(10.5).text_color(t.blocked).child(`Relancer fix désactivé : ${fixReason}`)),
          )
          .child(
            h_flex().gap(6).flex_wrap().items_center()
              .when(ticket.blocked_by.length > 0, (row) => row.child(badge(t, `Bloqué (${ticket.blocked_by.length})`, t.blocked)))
              .when(Boolean(ticket.pr), (row) =>
                row.child(badge(t, `PR #${ticket.pr.number}`, t.accent)).child(badge(t, prCi.label, prCi.color))
                  .when(ticket.pr.review === "changes-needed", (inner) => inner.child(badge(t, "Corrections demandées", t.blocked))),
              )
              .when(lost, (row) => row.child(badge(t, "Terminal disparu après redémarrage", t.working)))
              .child(div().text_size(10.5).text_color(t.dim).child(formatAge(ticket.updated_at, ui.nowMs)))
              .child(div().flex_1())
              .when(ticket.state === "ready" && !active, (row) =>
                row
                  .child(actionButton(t, `pin-tkt-${ticket.work_id}`, pinned ? "Retirer #1" : "↑ Passer en #1", busyCfg, (cx) => handlers.togglePin(ticket.work_id, !pinned, cx)))
                  .child(actionButton(t, `launch-tkt-${ticket.work_id}`, "Lancer", Boolean(blockReason), (cx) => handlers.openTicketLaunch(ticket, blockReason, cx), !blockReason, blockReason)),
              )
              .when(canFix, (row) =>
                row.child(actionButton(t, `fix-tkt-${ticket.work_id}`, "Relancer fix", Boolean(fixReason), (cx) => handlers.openFixLaunch(ticket, fixReason, cx), !fixReason, fixReason)),
              )
              .when(Boolean(run?.terminal_id && !vm.hcDown && !lost), (row) =>
                row
                  .child(actionButton(t, `open-tkt-${ticket.work_id}`, "Terminal", false, () => handlers.focusTerminal(run.terminal_id)))
                  .child(actionButton(t, `peek-tkt-${ticket.work_id}`, "Aperçu", false, () => handlers.peekTerminal(run.terminal_id)))
                  .child(actionButton(t, `close-tkt-${ticket.work_id}`, "Clore", false, (cx) => handlers.closeRun(run.terminal_id, run.run_id, cx))),
              ),
          );
      }),
    );
}

export function renderPrsTab(t, vm, ui, handlers) {
  const { reviews, capacity } = vm.state;
  const busyCfg = ui.busyAction?.startsWith("cfg:");
  const visible = ui.actionableOnly
    ? reviews.filter((review) => {
        const run = review.run_id ? vm.runs.get(review.run_id) : null;
        return (
          isReviewActionable(review) &&
          !isSourceDown(vm.state, review.repo, "forge") &&
          !isRunActive(run, vm.liveIds, !vm.hcDown)
        );
      })
    : reviews;

  return v_flex()
    .gap(8)
    .child(renderArbitratorPanel(t, vm, ui, handlers))
    .child(
      h_flex().gap(6).flex_wrap().items_center()
        .child(chipButton(t, "pr-todo", `À relire (${vm.counts.prs})`, ui.actionableOnly, (cx) => handlers.setActionableOnly(true, cx)))
        .child(chipButton(t, "pr-all", `Toutes (${reviews.length})`, !ui.actionableOnly, (cx) => handlers.setActionableOnly(false, cx)))
        .child(div().flex_1())
        .children(
          Object.entries(capacity?.repos ?? {}).map(([repo, cap]) =>
            actionButton(
              t,
              `auto-rev-${repo}`,
              cap.public ? `${shortRepo(repo)} Auto-review : verrouillé` : `${shortRepo(repo)} Auto-review : ${cap.auto_review ? "ON" : "OFF"}`,
              busyCfg || cap.public,
              (cx) => handlers.setConfig(`repo.${repo}.auto_review`, !cap.auto_review, cx),
              cap.auto_review && !cap.public,
              cap.public ? "Auto-review verrouillé sur les dépôts publics" : null,
            ),
          ),
        ),
    )
    .when(visible.length === 0, (el) => el.child(emptyBox(t, ui.actionableOnly ? "Aucune PR à relire." : "Aucune PR collectée.")))
    .children(
      visible.map((review) => {
        const down = isSourceDown(vm.state, review.repo, "forge");
        const repoCap = capacity?.repos?.[review.repo];
        const run = review.run_id ? vm.runs.get(review.run_id) : null;
        const lost = isLostRun(run, vm.liveIds, !vm.hcDown);
        const active = isRunActive(run, vm.liveIds, !vm.hcDown);
        const blockReason = launchBlockReason(vm, { repo: review.repo, sourceKind: "forge", activeRun: lost ? null : run });
        const ci = ciTone(t, review.ci);
        const verdict = verdictTone(t, review.verdict, review.head_sha);

        return card(t, `pr-${review.work_id}`, down ? `${t.blocked}55` : t.border)
          .child(
            h_flex().gap(6).items_center()
              .child(iconFor(t, review.forge, down ? t.blocked : t.muted, 13))
              .child(div().text_size(11).font_semibold().text_color(t.accent).child(`#${review.number}`))
              .child(div().text_size(11).text_color(t.muted).child(shortRepo(review.repo)))
              .when(review.is_draft, (row) => row.child(badge(t, "Brouillon", t.dim)))
              .when(Boolean(repoCap?.public), (row) => row.child(badge(t, "Public", t.muted)))
              .when(active, (row) => row.child(badge(t, "En cours", t.working)))
              .child(div().flex_1())
              .child(badge(t, ci.label, ci.color)),
          )
          .child(div().text_size(12).font_semibold().text_color(t.foreground).child(oneLine(review.title, ui.compact ? 72 : 128)))
          .when(Boolean(blockReason) && isReviewActionable(review) && !active, (el) =>
            el.child(div().text_size(10.5).text_color(t.blocked).child(`Relire désactivé : ${blockReason}`)),
          )
          .child(
            h_flex().gap(6).flex_wrap().items_center()
              .child(div().text_size(10.5).text_color(t.muted).child(review.author))
              .child(div().text_size(10.5).text_color(t.dim).child(`SHA ${shortSha(review.head_sha)}`))
              .when(Boolean(verdict), (row) => row.child(badge(t, verdict.label, verdict.color)))
              .when(down, (row) => row.child(badge(t, "Source en erreur", t.blocked)))
              .when(lost, (row) => row.child(badge(t, "Terminal disparu après redémarrage", t.working)))
              .child(div().text_size(10.5).text_color(t.dim).child(formatAge(review.updated_at, ui.nowMs)))
              .child(div().flex_1())
              .when(isReviewActionable(review) && !active, (row) =>
                row.child(actionButton(t, `launch-pr-${review.work_id}`, "Relire", Boolean(blockReason), (cx) => handlers.openReviewLaunch(review, blockReason, cx), !blockReason, blockReason)),
              )
              .when(Boolean(run?.terminal_id && !vm.hcDown && !lost), (row) =>
                row
                  .child(actionButton(t, `open-pr-${review.work_id}`, "Terminal", false, () => handlers.focusTerminal(run.terminal_id)))
                  .child(actionButton(t, `peek-pr-${review.work_id}`, "Aperçu", false, () => handlers.peekTerminal(run.terminal_id)))
                  .child(actionButton(t, `close-pr-${review.work_id}`, "Clore", false, (cx) => handlers.closeRun(run.terminal_id, run.run_id, cx))),
              ),
          );
      }),
    );
}
