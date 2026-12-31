import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  CATEGORY_META,
  CATEGORY_ORDER,
  SOURCE_ICONS,
  formatAge,
  isLostRun,
  isReviewActionable,
  isSourceDown,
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

export function actionButton(t, id, label, disabled, onClick, primary = false) {
  const bg = disabled ? t.surface : primary ? t.solid : t.raised;
  const fg = disabled ? t.dim : primary ? t.solid_foreground : t.foreground;
  let el = div()
    .id(id).role("button").px(8).py(4).rounded(6).flex_none()
    .text_size(11).font_semibold()
    .bg(bg).border_1().border_color(disabled ? t.border : primary ? t.solid : t.border)
    .text_color(fg).child(label);
  if (!disabled && onClick) {
    el = el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => onClick(cx));
  }
  return el;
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

function noticeBanner(t, id, tone, tag, message) {
  return h_flex()
    .id(id).px(9).py(6).gap(6).rounded(7).items_center()
    .bg(`${tone}1a`).border_1().border_color(`${tone}55`)
    .child(badge(t, tag, tone))
    .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.foreground).child(message));
}

export function renderBanners(t, vm, nowMs, compact) {
  const banners = [];
  if (vm.state.paused) {
    banners.push(noticeBanner(t, "banner-paused", t.working, "PAUSE", "Observation seule — aucun lancement auto sur ce Mac."));
  }
  if (vm.stale) {
    banners.push(noticeBanner(t, "banner-stale", t.working, "OBSOLÈTE", `État daté de ${vm.ageLabel} (> 15 min). Actualisez en lecture seule.`));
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

function renderInterventionCard(t, vm, item, ui, handlers) {
  const canFocus = Boolean(item.terminal_id && !vm.hcDown && !item.terminalMissing);
  const deliveryColor =
    item.delivery === "applied" ? t.done : item.delivery === "uncertain" || item.delivery === "stale" ? t.blocked : t.working;
  return card(t, `int-${item.fingerprint}`, item.terminalMissing ? `${t.working}66` : t.border)
    .child(
      h_flex().gap(6).items_center()
        .child(iconFor(t, item.origin === "product" ? "inbox" : "hc", t.muted, 12))
        .child(div().flex_1().min_w(0).font_semibold().text_size(12).text_color(t.foreground).child(oneLine(item.title, ui.compact ? 70 : 120)))
        .when(Boolean(item.repo), (row) => row.child(badge(t, shortRepo(item.repo), t.muted))),
    )
    .when(Boolean(item.body), (el) => el.child(div().text_size(11.5).text_color(t.muted).child(oneLine(item.body, ui.compact ? 110 : 200))))
    .child(
      h_flex().gap(6).flex_wrap().items_center()
        .when(item.terminalMissing, (row) => row.child(badge(t, "Terminal disparu après redémarrage", t.working)))
        .when(item.delivery && item.delivery !== "none", (row) => row.child(badge(t, `Remise : ${item.delivery}`, deliveryColor)))
        .child(div().text_size(10.5).text_color(t.dim).child(formatAge(item.observed_at, ui.nowMs)))
        .child(div().flex_1())
        .when(Boolean(item.terminal_id), (row) =>
          row.child(actionButton(t, `focus-${item.fingerprint}`, "Rejoindre la CLI", !canFocus, () => handlers.focusTerminal(item.terminal_id))),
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
                .child(badge(t, "Reprise Lot 3", t.muted)),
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

export function renderFileTab(t, vm, ui) {
  const { capacity, queue } = vm.state;
  const repoEntries = Object.entries(capacity?.repos ?? {});
  return v_flex()
    .gap(8)
    .child(
      card(t, "file-capacity")
        .child(
          h_flex().items_center().justify_between()
            .child(div().font_semibold().text_size(11.5).text_color(t.foreground).child("Capacité · ce Mac"))
            .child(badge(t, `${capacity?.active ?? 0} / ${capacity?.max_active ?? 0} actifs`, (capacity?.active ?? 0) >= (capacity?.max_active ?? 0) ? t.working : t.done)),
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
                h_flex().gap(5).flex_none().items_center()
                  .child(div().text_size(11).text_color(t.muted).child(`${cap.active}/${cap.max_active}`))
                  .child(badge(t, cap.auto_tickets || cap.auto_review ? "Auto" : "Manuel", cap.auto_tickets || cap.auto_review ? t.accent : t.dim)),
              ),
          ),
        ),
    )
    .when(queue.length === 0, (el) => el.child(emptyBox(t, "File vide.")))
    .children(
      queue.map((entry) => {
        const down = vm.hcDown || isSourceDown(vm.state, entry.repo, entry.kind === "review" ? "forge" : "tracker");
        const reason = down
          ? vm.hcDown ? "Herdr Core indisponible" : "Source en erreur"
          : entry.wait_reason ?? (entry.launchable ? "Prêt (lancement au Lot 3)" : "En attente");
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
              .child(div().text_size(11).text_color(down ? t.blocked : t.dim).child(oneLine(reason, 60)))
              .child(div().flex_1())
              .child(actionButton(t, `launch-q-${entry.rank}`, "Lancer", true, null)),
          );
      }),
    );
}

export function renderTicketsTab(t, vm, ui, handlers) {
  const { tickets } = vm.state;
  const visible = ui.actionableOnly
    ? tickets.filter((ticket) => ticket.state === "ready" && !isSourceDown(vm.state, ticket.repo, "tracker"))
    : tickets;

  return v_flex()
    .gap(8)
    .child(
      h_flex().gap(6).items_center()
        .child(chipButton(t, "tkt-ready", `Prêts (${vm.counts.tickets})`, ui.actionableOnly, (cx) => handlers.setActionableOnly(true, cx)))
        .child(chipButton(t, "tkt-all", `Tous (${tickets.length})`, !ui.actionableOnly, (cx) => handlers.setActionableOnly(false, cx))),
    )
    .when(visible.length === 0, (el) => el.child(emptyBox(t, ui.actionableOnly ? "Aucun ticket prêt à lancer." : "Aucun ticket collecté.")))
    .children(
      visible.map((ticket) => {
        const down = isSourceDown(vm.state, ticket.repo, "tracker");
        const run = ticket.run_id ? vm.runs.get(ticket.run_id) : null;
        const lost = isLostRun(run, vm.liveIds, !vm.hcDown);
        const stateColor = ticket.state === "ready" ? t.done : ticket.state === "started" ? t.working : ticket.state === "blocked" ? t.blocked : t.muted;
        const prCi = ticket.pr ? ciTone(t, ticket.pr.ci) : null;
        return card(t, `tkt-${ticket.work_id}`, down ? `${t.blocked}55` : t.border)
          .child(
            h_flex().gap(6).items_center()
              .child(iconFor(t, ticket.tracker, down ? t.blocked : t.muted, 13))
              .child(div().text_size(11).font_semibold().text_color(t.accent).child(ticket.key))
              .when(Boolean(ticket.priority), (row) => row.child(badge(t, ticket.priority, ticket.priority === "P0" ? t.blocked : t.working)))
              .child(div().text_size(11).text_color(t.muted).child(shortRepo(ticket.repo)))
              .child(div().flex_1())
              .child(badge(t, down ? "Source en erreur" : ticket.state, down ? t.blocked : stateColor)),
          )
          .child(div().text_size(12).font_semibold().text_color(t.foreground).child(oneLine(ticket.title, ui.compact ? 72 : 128)))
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
              .when(Boolean(run?.terminal_id && !vm.hcDown && !lost), (row) =>
                row.child(actionButton(t, `open-tkt-${ticket.work_id}`, "Terminal", false, () => handlers.focusTerminal(run.terminal_id))),
              ),
          );
      }),
    );
}

export function renderPrsTab(t, vm, ui, handlers) {
  const { reviews } = vm.state;
  const visible = ui.actionableOnly
    ? reviews.filter((review) => isReviewActionable(review) && !isSourceDown(vm.state, review.repo, "forge"))
    : reviews;

  return v_flex()
    .gap(8)
    .child(
      h_flex().gap(6).items_center()
        .child(chipButton(t, "pr-todo", `À relire (${vm.counts.prs})`, ui.actionableOnly, (cx) => handlers.setActionableOnly(true, cx)))
        .child(chipButton(t, "pr-all", `Toutes (${reviews.length})`, !ui.actionableOnly, (cx) => handlers.setActionableOnly(false, cx))),
    )
    .when(visible.length === 0, (el) => el.child(emptyBox(t, ui.actionableOnly ? "Aucune PR à relire." : "Aucune PR collectée.")))
    .children(
      visible.map((review) => {
        const down = isSourceDown(vm.state, review.repo, "forge");
        const repoCap = vm.state.capacity?.repos?.[review.repo];
        const run = review.run_id ? vm.runs.get(review.run_id) : null;
        const lost = isLostRun(run, vm.liveIds, !vm.hcDown);
        const ci = ciTone(t, review.ci);
        const verdict = verdictTone(t, review.verdict, review.head_sha);
        return card(t, `pr-${review.work_id}`, down ? `${t.blocked}55` : t.border)
          .child(
            h_flex().gap(6).items_center()
              .child(iconFor(t, review.forge, down ? t.blocked : t.muted, 13))
              .child(div().text_size(11).font_semibold().text_color(t.accent).child(`#${review.number}`))
              .child(div().text_size(11).text_color(t.muted).child(shortRepo(review.repo)))
              .when(review.is_draft, (row) => row.child(badge(t, "Brouillon", t.dim)))
              .when(Boolean(repoCap?.public), (row) => row.child(badge(t, "Auto-review verrouillé", t.muted)))
              .child(div().flex_1())
              .child(badge(t, ci.label, ci.color)),
          )
          .child(div().text_size(12).font_semibold().text_color(t.foreground).child(oneLine(review.title, ui.compact ? 72 : 128)))
          .child(
            h_flex().gap(6).flex_wrap().items_center()
              .child(div().text_size(10.5).text_color(t.muted).child(review.author))
              .child(div().text_size(10.5).text_color(t.dim).child(`SHA ${shortSha(review.head_sha)}`))
              .when(Boolean(verdict), (row) => row.child(badge(t, verdict.label, verdict.color)))
              .when(down, (row) => row.child(badge(t, "Source en erreur", t.blocked)))
              .when(lost, (row) => row.child(badge(t, "Terminal disparu après redémarrage", t.working)))
              .child(div().text_size(10.5).text_color(t.dim).child(formatAge(review.updated_at, ui.nowMs)))
              .child(div().flex_1())
              .when(Boolean(run?.terminal_id && !vm.hcDown && !lost), (row) =>
                row.child(actionButton(t, `open-pr-${review.work_id}`, "Terminal", false, () => handlers.focusTerminal(run.terminal_id))),
              ),
          );
      }),
    );
}
