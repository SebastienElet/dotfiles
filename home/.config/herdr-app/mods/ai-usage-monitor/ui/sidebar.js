// Compact left-sidebar view (`props: { mode: "sidebar" }`) designed to dock
// under Herdr's Agents list: one quiet row per live provider with a mini bar,
// remaining %, and reset countdown (or depletion forecast), plus a compact
// pill stack when folded to the 44px rail.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, settings } from "herdr";
import {
  clampFraction,
  computeWindowPace,
  formatDuration,
  formatContextFill,
  groupDepletionForecast,
  healthLevel,
} from "../format.js";

const RAIL_WIDTH_PX = 64;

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

function providerAttention(frac, inc) {
  const level = healthLevel(frac);
  const hasInc = Boolean(inc && inc.indicator && inc.indicator !== "none");
  const majorInc = Boolean(hasInc && (inc.indicator === "major" || inc.indicator === "critical"));
  if (level === "critical" || majorInc) {
    return { level, hasInc, majorInc, state: "error" };
  }
  if (level === "warning" || hasInc) {
    return { level, hasInc, majorInc, state: "alert" };
  }
  return { level, hasInc, majorInc, state: "normal" };
}

function paceColor(t, pace, state) {
  if (state !== "normal" && pace && pace.deltaPct <= -10) return t.blocked;
  return t.dim;
}

function formatPaceDelta(pace) {
  if (!pace) return "";
  return pace.deltaPct > 0 ? `+${pace.deltaPct}%` : `${pace.deltaPct}%`;
}

function renderIndicator(id, t, state, color) {
  if (state === "error") {
    return svg("mods/ai-usage-monitor/icons/error.svg")
      .id(`sb-${id}-dot`)
      .size(11)
      .flex_none()
      .text_color(t.blocked)
      .loop("opacity", { from: 0.3, to: 1, period: 1400 });
  }
  if (state === "alert") {
    return svg("mods/ai-usage-monitor/icons/alert.svg")
      .id(`sb-${id}-dot`)
      .size(11)
      .flex_none()
      .text_color(t.blocked);
  }
  return div().id(`sb-${id}-dot`).size(5).rounded_full().flex_none().bg(color);
}

function buildProviderTooltip(name, pctNum, usedPct, attn, rightSub, forecast) {
  const parts = [`${name} ${pctNum}% left (${usedPct}% used)`];
  if (attn.level === "critical") parts.push("error");
  else if (attn.level === "warning") parts.push("alert");
  if (attn.hasInc) parts.push(attn.majorInc ? "provider outage" : "provider degraded");
  if (rightSub) parts.push(forecast ? rightSub : `resets in ${rightSub}`);
  return parts.join(" · ");
}

function renderRailPill(id, pctNum, state, t) {
  const vivid = state !== "normal";
  const fillColor = vivid ? t.blocked : t.muted;
  const emptyAlert = pctNum <= 0 && vivid;
  return h_flex()
    .id(`sb-rail-${id}-track`)
    .w(24)
    .h(3)
    .rounded_full()
    .bg(t.border)
    .when(emptyAlert, (el) =>
      el
        .border(1)
        .border_color(t.blocked)
        .when(state === "error", (b) => b.loop("opacity", { from: 0.35, to: 1, period: 1400 })),
    )
    .overflow_hidden()
    .when(pctNum > 0, (el) =>
      el.child(
        div()
          .id(`sb-rail-${id}-fill`)
          .h_full()
          .w(`${pctNum}%`)
          .rounded_full()
          .bg(fillColor)
          .when(state === "error", (bar) =>
            bar.loop("opacity", { from: 0.35, to: 1, period: 1400 }),
          ),
      ),
    );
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
  const highCtxState = highCtx
    ? highCtx.ctx.level === "critical"
      ? "error"
      : highCtx.ctx.level === "warning"
        ? "alert"
        : "normal"
    : "normal";

  const rows = groups.map((g) => {
    const frac = clampFraction(g.summary.maxFrac);
    const pctNum = Math.round(frac * 100);
    const usedPct = 100 - pctNum;
    const attn = providerAttention(frac, incidents[g.provider.id]);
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
    const tooltip = buildProviderTooltip(
      g.provider.shortName,
      pctNum,
      usedPct,
      attn,
      rightSub,
      forecast,
    );
    return { g, pctNum, attn, isActive, pace, forecast, rightSub, paceTag, tooltip };
  });

  const zoom = settings()?.zoom || 1;
  const narrow = (view.sidebarWidth || 268) / zoom <= RAIL_WIDTH_PX;
  const onSize = (size, cx) => {
    if (Math.abs(size.width - (view.sidebarWidth || 268)) >= 2) {
      view.sidebarWidth = size.width;
      cx.notify();
    }
  };

  if (narrow) {
    const tooltipParts = rows.map((r) => r.tooltip);
    if (highCtx) {
      tooltipParts.push(
        `${highCtx.agent.programName} context ${highCtx.ctx.pct}%${highCtxState !== "normal" ? ` · ${highCtxState}` : ""}`,
      );
    }
    const railTooltip =
      tooltipParts.length > 0
        ? `${tooltipParts.join(" · ")} · Click for details`
        : "No active providers · Click for details";

    return v_flex()
      .id("ai-usage-sidebar-root")
      .size_full()
      .px(6)
      .py(4)
      .items_center()
      .justify_center()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .on_size_change(onSize)
      .child(
        v_flex()
          .id("ai-usage-sidebar-rail-card")
          .px(4)
          .py(4)
          .gap(4)
          .rounded(6)
          .items_center()
          .justify_center()
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .tooltip(railTooltip)
          .on_mouse_down("left", stop)
          .on_click(openFull)
          .when(rows.length === 0, (el) =>
            el.child(div().w(24).h(3).rounded_full().bg(t.border)),
          )
          .children(rows.map((r) => renderRailPill(r.g.provider.id, r.pctNum, r.attn.state, t)))
          .when(Boolean(highCtx), (el) =>
            el.child(renderRailPill("ctx", highCtx.ctx.pct, highCtxState, t)),
          ),
      );
  }

  return v_flex()
    .id("ai-usage-sidebar-root")
    .w_full()
    .px(10)
    .pt(8)
    .pb(4)
    .gap(6)
    .bg(t.chrome)
    .border_t(1)
    .border_color(t.border)
    .on_size_change(onSize)
    .when(rows.length === 0, (el) =>
      el.child(
        div()
          .id("ai-usage-sidebar-empty")
          .px(6)
          .py(4)
          .rounded(6)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_mouse_down("left", stop)
          .on_click(openFull)
          .text_size(10.5)
          .text_color(t.dim)
          .child("No active providers"),
      ),
    )
    .children(
      rows.map(({ g, pctNum, attn, isActive, pace, forecast, rightSub, paceTag, tooltip }) => {
        const vivid = attn.state !== "normal";
        const gaugeColor = vivid ? t.blocked : t.muted;
        const valueColor = vivid ? t.blocked : isActive ? t.foreground : t.muted;
        const emptyAlert = pctNum <= 0 && vivid;

        return v_flex()
          .id(`sb-prov-${g.provider.id}`)
          .px(6)
          .py(4)
          .gap(3)
          .rounded(6)
          .when(isActive, (el) => el.bg(t.selected))
          .cursor_pointer()
          .hover((s) => s.bg(isActive ? t.selected : t.hover))
          .tooltip(`${tooltip} · Click for details`)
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
                  .child(renderIndicator(`prov-${g.provider.id}`, t, attn.state, gaugeColor))
                  .child(
                    div()
                      .text_size(11)
                      .font_medium()
                      .text_color(vivid ? t.blocked : isActive ? t.foreground : t.muted)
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
                        .text_color(paceColor(t, pace, attn.state))
                        .child(paceTag),
                    ),
                  )
                  .when(Boolean(rightSub), (el) =>
                    el.child(
                      div()
                        .text_size(9.5)
                        .text_color(forecast && vivid ? t.blocked : t.dim)
                        .child(rightSub),
                    ),
                  )
                  .child(
                    div()
                      .text_size(11)
                      .font_semibold()
                      .text_color(valueColor)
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
              .when(emptyAlert, (el) => el.border(1).border_color(t.blocked))
              .overflow_hidden()
              .when(pctNum > 0, (el) =>
                el.child(div().h_full().w(`${pctNum}%`).rounded_full().bg(gaugeColor)),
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
    .when(Boolean(highCtx), (el) => {
      const ctxVivid = highCtxState !== "normal";
      const ctxTooltip = `${highCtx.agent.programName} context ${highCtx.ctx.pct}% (${highCtx.ctx.detail})${ctxVivid ? ` · ${highCtxState}` : ""}`;
      return el.child(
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
          .border_color(ctxVivid ? t.blocked : t.border)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .tooltip(ctxTooltip)
          .on_mouse_down("left", stop)
          .on_click(() => {
            try {
              run("agent.focus", { terminal: highCtx.agent.address });
            } catch {
              // Tab closed.
            }
          })
          .child(
            h_flex()
              .flex_1()
              .min_w(0)
              .gap(5)
              .items_center()
              .when(ctxVivid, (inner) => inner.child(renderIndicator("ctx", t, highCtxState, t.blocked)))
              .child(
                div()
                  .text_size(10)
                  .text_color(ctxVivid ? t.blocked : t.muted)
                  .truncate()
                  .child(`${highCtx.agent.programName} context`),
              ),
          )
          .child(
            div()
              .flex_none()
              .text_size(10)
              .font_semibold()
              .text_color(ctxVivid ? t.blocked : t.muted)
              .child(highCtx.ctx.label),
          ),
      );
    });
}
