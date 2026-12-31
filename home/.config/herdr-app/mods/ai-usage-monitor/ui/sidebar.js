// Compact left-sidebar view (`props: { mode: "sidebar" }`) designed to dock
// under Herdr's Agents list: one quiet row per live provider with a mini bar,
// remaining %, and reset countdown (or depletion forecast).
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run } from "herdr";
import {
  clampFraction,
  computeWindowPace,
  formatDuration,
  formatContextFill,
  groupDepletionForecast,
  healthColor,
  machineName,
} from "../format.js";

function governingBucketForGroup(group, barWindow) {
  let chosen = null;
  for (const { snap } of group.live || []) {
    const allBuckets = [];
    for (const grp of snap?.groups || []) {
      for (const b of grp?.buckets || []) allBuckets.push(b);
    }
    const matching =
      barWindow === "5h" || barWindow === "weekly"
        ? allBuckets.filter((b) => b.window === barWindow)
        : [];
    const pool = matching.length > 0 ? matching : allBuckets;
    let snapBest = null;
    for (const b of pool) {
      const rem = clampFraction(b.remainingFraction);
      if (snapBest === null || rem < clampFraction(snapBest.remainingFraction)) {
        snapBest = b;
      }
    }
    if (
      snapBest &&
      (chosen === null ||
        clampFraction(snapBest.remainingFraction) > clampFraction(chosen.remainingFraction))
    ) {
      chosen = snapBest;
    }
  }
  return chosen;
}

function paceColor(t, pace) {
  if (!pace) return t.dim;
  if (pace.deltaPct <= -30) return t.blocked;
  if (pace.deltaPct <= -10) return t.working;
  if (pace.deltaPct >= 15) return t.done;
  return t.dim;
}

function formatPaceDelta(pace) {
  if (!pace) return "";
  return pace.deltaPct > 0 ? `+${pace.deltaPct}%` : `${pace.deltaPct}%`;
}

export function renderSidebarView(view, t, machine, snapshots) {
  const stop = (_e, cx) => cx.stop_propagation();
  const groups = view.barProviderGroups(machine, snapshots);
  const barWindow = view.readPrefs().barWindow;
  const historyMap = view.readHistory();
  const incidents = view.readIncidentsMap();
  const activeAgentId = view.activeAgentProviderId();
  const openFull = () => {
    const act = view.openPanelAction();
    if (act) run(act.name, act.args);
  };

  // Surface the fullest agent context >= 75% as a single actionable row.
  const spend = view.readAgentSpend();
  let highCtx = null;
  for (const a of view.listAgents()) {
    const s = spend[a.address];
    const ctx = s ? formatContextFill(s.contextTokens, s.contextWindow) : null;
    if (ctx && ctx.pct >= 75 && (!highCtx || ctx.pct > highCtx.ctx.pct)) {
      highCtx = { agent: a, ctx };
    }
  }

  return v_flex()
    .id("ai-usage-sidebar-root")
    .w_full()
    .px(10)
    .py(8)
    .gap(6)
    .bg(t.chrome)
    .border_t(1)
    .border_color(t.border)
    .child(
      h_flex()
        .id("sidebar-header")
        .items_center()
        .justify_between()
        .gap(6)
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_mouse_down("left", stop)
        .on_click(openFull)
        .child(div().text_size(10).font_semibold().text_color(t.dim).child("AI USAGE"))
        .child(div().text_size(9.5).text_color(t.dim).truncate().child(machineName(machine))),
    )
    .when(groups.length === 0, (el) =>
      el.child(div().text_size(10.5).text_color(t.dim).child("No active providers")),
    )
    .children(
      groups.map((g) => {
        const frac = clampFraction(g.summary.maxFrac);
        const pctNum = Math.round(frac * 100);
        const inc = incidents[g.provider.id];
        const hasInc = Boolean(inc && inc.indicator && inc.indicator !== "none");
        const dotColor = hasInc
          ? inc.indicator === "major" || inc.indicator === "critical"
            ? t.blocked
            : t.working
          : healthColor(t, frac);
        const isActive = g.provider.id === activeAgentId;
        const bucket = governingBucketForGroup(g, barWindow);
        const pace = bucket
          ? computeWindowPace(bucket.window, bucket.remainingFraction, bucket.resetMs, view.now)
          : null;
        const forecast = groupDepletionForecast(g.live, historyMap, view.now);
        const resetMs =
          bucket?.resetMs && bucket.resetMs > view.now ? bucket.resetMs : g.summary.soonestReset;
        const rightSub = forecast
          ? `out ~${formatDuration(forecast.etaMs)}`
          : resetMs && resetMs > view.now
            ? formatDuration(resetMs - view.now)
            : "";
        const paceTag = !forecast && pace ? formatPaceDelta(pace) : "";

        return v_flex()
          .id(`sb-prov-${g.provider.id}`)
          .px(6)
          .py(4)
          .gap(3)
          .rounded(6)
          .when(isActive, (el) => el.bg(t.selected))
          .cursor_pointer()
          .hover((s) => s.bg(isActive ? t.selected : t.hover))
          .on_mouse_down("left", stop)
          .on_click(openFull)
          .child(
            h_flex()
              .items_center()
              .justify_between()
              .gap(6)
              .child(
                h_flex()
                  .flex_1()
                  .min_w(0)
                  .gap(5)
                  .items_center()
                  .child(div().size(5).rounded_full().flex_none().bg(dotColor))
                  .child(
                    div()
                      .text_size(11)
                      .font_medium()
                      .text_color(isActive ? t.foreground : t.muted)
                      .truncate()
                      .child(g.provider.shortName),
                  ),
              )
              .child(
                h_flex()
                  .flex_none()
                  .gap(5)
                  .items_center()
                  .when(Boolean(paceTag), (el) =>
                    el.child(
                      div()
                        .text_size(9.5)
                        .font_medium()
                        .text_color(paceColor(t, pace))
                        .child(paceTag),
                    ),
                  )
                  .when(Boolean(rightSub), (el) =>
                    el.child(
                      div()
                        .text_size(9.5)
                        .text_color(forecast ? t.blocked : t.dim)
                        .child(rightSub),
                    ),
                  )
                  .child(
                    div()
                      .text_size(11)
                      .font_semibold()
                      .text_color(dotColor)
                      .child(g.summary.text),
                  ),
              ),
          )
          .child(
            h_flex()
              .relative()
              .w_full()
              .h(5)
              .rounded_full()
              .bg(t.border)
              .overflow_hidden()
              .when(pctNum > 0, (el) =>
                el.child(div().h_full().w(`${pctNum}%`).rounded_full().bg(dotColor)),
              )
              .when(Boolean(pace && pace.expectedPct > 2 && pace.expectedPct < 98), (el) =>
                el.child(
                  div()
                    .absolute()
                    .top(0)
                    .bottom(0)
                    .left(`${pace.expectedPct}%`)
                    .w(2)
                    .bg(t.foreground),
                ),
              ),
          );
      }),
    )
    .when(Boolean(highCtx), (el) =>
      el.child(
        h_flex()
          .id(`sb-ctx-${highCtx.agent.address}`)
          .px(6)
          .py(4)
          .gap(6)
          .items_center()
          .justify_between()
          .rounded(6)
          .bg(t.surface)
          .border(1)
          .border_color(highCtx.ctx.level === "critical" ? t.blocked : t.working)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_mouse_down("left", stop)
          .on_click(() => {
            try {
              run("agent.focus", { terminal: highCtx.agent.address });
            } catch {
              // Tab closed.
            }
          })
          .child(
            div()
              .text_size(10)
              .text_color(t.muted)
              .truncate()
              .child(`${highCtx.agent.programName} context`),
          )
          .child(
            div()
              .flex_none()
              .text_size(10)
              .font_semibold()
              .text_color(highCtx.ctx.level === "critical" ? t.blocked : t.working)
              .child(highCtx.ctx.label),
          ),
      ),
    );
}
