// "Agent tabs" card: each running agent terminal with the tokens and
// API-equivalent cost of its session, and any usage limit it hit (with
// resume-at-reset, resume-now and dismiss).
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run } from "herdr";
import {
  formatResetClock,
  formatTokensCompact,
  formatContextFill,
  formatCacheWarmth,
  formatMemoryMb,
  isHeavyIdleAgent,
  switchAlternatives,
  machineName,
  redactText,
  identitiesShown,
} from "../format.js";
import { getProvider } from "../providers/index.js";

function statusColor(t, status, limited) {
  if (limited || status === "blocked") return t.blocked;
  if (status === "working") return t.working;
  if (status === "done") return t.done;
  return t.dim;
}

function smallButton(t, id, label, onClick, { active = false } = {}) {
  return div()
    .id(id)
    .px(7)
    .h(20)
    .flex()
    .items_center()
    .rounded(5)
    .border(1)
    .border_color(active ? t.accent : t.border)
    .bg(active ? t.selected : t.background)
    .text_size(10.5)
    .text_color(active ? t.foreground : t.muted)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      onClick(cx);
    })
    .child(label);
}

/** Null when there are no agent tabs (for `providerId`, when given). */
export function renderAgentsCard(view, t, { providerId = null } = {}) {
  const list = view.listAgents().filter((a) => !providerId || a.providerId === providerId);
  if (!list.length) return null;
  const spend = view.readAgentSpend();
  const limits = view.readLimits();
  const prefs = view.readPrefs();
  const now = view.now || Date.now();
  const snapshots = view.readSnapshots();
  const multiMachine = new Set(list.map((a) => a.machine || "")).size > 1;
  const anyReadable = list.some((a) => a.kind);
  const logsOff = anyReadable && list.every((a) => !a.kind || !view.logsAllowed(a.machine));
  const total = list.reduce((sum, a) => sum + (spend[a.address]?.costUsd || 0), 0);

  const rows = list.map((a) => {
    const s = spend[a.address];
    const L = limits[a.address];
    const name = (a.providerId && getProvider(a.providerId)?.shortName) || a.programName;
    // Space/pane names are the person's own labels; with identities hidden the
    // host names, addresses, emails and home paths they may contain are masked.
    const where = a.where && !identitiesShown() ? redactText(a.where, true) : a.where;
    const place = [multiMachine ? (a.machine ? machineName(a.machine) : "this computer") : null, where].filter(Boolean).join(" · ");
    const hasUsage = Boolean(s && (s.tokens > 0 || s.turns > 0));
    const right = hasUsage
      ? `${formatTokensCompact(s.tokens)} tok · $${s.costUsd.toFixed(2)}`
      : a.kind && view.logsAllowed(a.machine)
        ? "…"
        : "";
    const ctx = s ? formatContextFill(s.contextTokens, s.contextWindow) : null;
    const ctxColor = ctx
      ? ctx.level === "critical"
        ? t.blocked
        : ctx.level === "warning"
          ? t.working
          : t.muted
      : t.dim;
    const cache = s?.cacheTtlMs && s?.cacheAt ? formatCacheWarmth(s.cacheAt, s.cacheTtlMs, now) : null;
    const memLabel = s ? formatMemoryMb(s.rssMb) : null;
    const heavyIdle = isHeavyIdleAgent(a, s, now);
    const canCompact = Boolean(
      a.kind === "claude" && ctx && ctx.pct >= 75 && a.status !== "working" && a.status !== "blocked" && !L,
    );
    const sub = hasUsage
      ? [s.model ? redactText(s.model) : null, `${s.turns} turn${s.turns === 1 ? "" : "s"}`].filter(Boolean).join(" · ")
      : null;

    const row = v_flex()
      .id(`agent-row-${a.address}`)
      .px(8)
      .py(6)
      .gap(4)
      .rounded(7)
      .cursor_pointer()
      .hover((st) => st.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => {
        try {
          run("agent.focus", { terminal: a.address });
        } catch {
          // The tab closed meanwhile.
        }
      })
      .child(
        h_flex()
          .items_center()
          .gap(7)
          .child(div().size(7).rounded_full().flex_none().bg(statusColor(t, a.status, Boolean(L))))
          .child(div().flex_none().text_size(12).font_medium().text_color(t.foreground).child(name))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(place))
          .when(Boolean(right), (el) =>
            el.child(div().flex_none().text_size(11).text_color(t.muted).child(right)),
          ),
      )
      .when(Boolean((sub || ctx || cache || memLabel) && !L), (el) =>
        el.child(
          v_flex()
            .pl(14)
            .gap(4)
            .child(
              h_flex()
                .items_center()
                .justify_between()
                .gap(6)
                .child(
                  h_flex()
                    .flex_1()
                    .min_w(0)
                    .gap(6)
                    .items_center()
                    .when(Boolean(sub), (el2) =>
                      el2.child(div().text_size(10.5).text_color(t.dim).truncate().child(sub)),
                    )
                    .when(Boolean(memLabel), (el2) =>
                      el2.child(
                        div()
                          .flex_none()
                          .px(5)
                          .py(1)
                          .rounded(4)
                          .bg(t.background)
                          .border(1)
                          .border_color(heavyIdle ? t.working : t.border)
                          .text_size(9.5)
                          .text_color(heavyIdle ? t.working : t.dim)
                          .child(heavyIdle ? `${memLabel} · idle` : memLabel),
                      ),
                    )
                    .when(Boolean(cache), (el2) =>
                      el2.child(
                        div()
                          .flex_none()
                          .px(5)
                          .py(1)
                          .rounded(4)
                          .bg(t.background)
                          .border(1)
                          .border_color(t.border)
                          .text_size(9.5)
                          .text_color(t.done)
                          .child(cache.label),
                      ),
                    ),
                )
                .child(
                  h_flex()
                    .flex_none()
                    .gap(5)
                    .items_center()
                    .when(Boolean(ctx), (el2) =>
                      el2.child(
                        div()
                          .text_size(10)
                          .font_medium()
                          .text_color(ctxColor)
                          .child(`${ctx.label} (${ctx.detail})`),
                      ),
                    )
                    .when(canCompact, (el2) =>
                      el2.child(
                        smallButton(t, `agent-compact-${a.address}`, "/compact", (cx) =>
                          view.sendCompact(a.address, cx),
                        ),
                      ),
                    ),
                ),
            )
            .when(Boolean(ctx), (el2) =>
              el2.child(
                h_flex()
                  .w_full()
                  .h(3)
                  .rounded_full()
                  .bg(t.border)
                  .overflow_hidden()
                  .when(ctx.pct > 0, (el3) =>
                    el3.child(div().h_full().w(`${ctx.pct}%`).rounded_full().bg(ctxColor)),
                  ),
              ),
            ),
        ),
      );

    if (!L) return row;
    const when = L.resetAt ? `resets ${formatResetClock(L.resetAt, now)}` : "reset time unknown";
    const state = L.resumedAt
      ? `Resumed ${formatResetClock(L.resumedAt, now)}`
      : L.failed
        ? "Couldn't resume it"
        : L.armed
          ? L.resetAt
            ? `Hit its usage limit · resumes after ${formatResetClock(L.resetAt, now)}`
            : "Hit its usage limit · resumes when its quota is back"
          : `Hit its usage limit · ${when}`;
    const liveOnMachine = view.allLiveItems([a.machine], snapshots);
    const lowItem =
      liveOnMachine.find((x) => x.provider.id === a.providerId) ||
      { provider: { id: a.providerId || "" }, entry: { key: "" } };
    const alt = switchAlternatives(liveOnMachine, lowItem, 1).find((x) => Boolean(x.provider.launchCmd)) || null;
    return row.child(
      v_flex()
        .pl(14)
        .gap(5)
        .child(div().text_size(10.5).text_color(t.blocked).child(state))
        .child(
          h_flex()
            .gap(5)
            .flex_wrap()
            .when(!L.resumedAt, (el) =>
              el.child(
                smallButton(
                  t,
                  `agent-arm-${a.address}`,
                  L.armed ? "Resume at reset ✓" : "Resume at reset",
                  (cx) => view.setResumeArmed(a.address, !L.armed, cx),
                  { active: L.armed },
                ),
              ),
            )
            .child(smallButton(t, `agent-now-${a.address}`, "Resume now", (cx) => view.resumeNow(a.address, cx)))
            .when(Boolean(alt), (el) =>
              el.child(
                smallButton(
                  t,
                  `agent-switch-${a.address}`,
                  `Switch to ${(prefs.showEmails ? alt.entry.label : alt.entry.alias) || alt.provider.shortName}`,
                  () => view.launchAccount(alt.provider, alt.entry, a.space),
                ),
              ),
            )
            .child(smallButton(t, `agent-dismiss-${a.address}`, "Dismiss", (cx) => view.dismissLimit(a.address, cx))),
        ),
    );
  });

  return v_flex()
    .id(providerId ? `agents-card-${providerId}` : "agents-card")
    .p(10)
    .gap(4)
    .rounded(9)
    .bg(t.surface)
    .border(1)
    .border_color(t.border)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .px(2)
        .pb(2)
        .child(div().text_size(11).font_medium().text_color(t.muted).child("AGENT TABS"))
        .child(
          div()
            .text_size(10.5)
            .text_color(t.dim)
            .child(total > 0 ? `$${total.toFixed(2)} at API prices` : `${list.length} open`),
        ),
    )
    .children(rows)
    .when(logsOff, (el) =>
      el.child(
        div()
          .px(2)
          .pt(2)
          .text_size(10)
          .text_color(t.dim)
          .child("Turn on Settings → Privacy → Token stats from agent logs to see each tab's tokens and cost."),
      ),
    )
    .when(!prefs.inspectAgentScreens, (el) =>
      el.child(
        div().px(2).pt(2).text_size(10).text_color(t.dim).child("Screen inspection is off (Settings → Privacy)."),
      ),
    );
}
