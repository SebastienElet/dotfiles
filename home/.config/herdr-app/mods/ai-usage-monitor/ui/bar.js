// Quiet bottom status bar + read-only HoverCard renderer.
import { div } from "gpui-kit";
import { v_flex, h_flex, HoverCard } from "gpui-base";
import { formatEntryTitle, machineStorageKey } from "../providers/accounts.js";
import {
  clampFraction,
  formatDuration,
  formatRelativeAge,
  formatAccountTag,
  formatCreditsTag,
  estimateBurnEta,
  groupDepletionForecast,
  healthColor,
  healthLevel,
  machineName,
} from "../format.js";
import {
  compactBucketLine,
  formatHealthLine,
  renderIncidentBadge,
  renderRunningBadge,
  renderBackoffBadge,
} from "./components.js";

function renderHoverAccountRow(
  view,
  t,
  provider,
  entry,
  snap,
  historyMap,
  incident,
  runningCount,
  backoff,
  { isActive, showProviderName, indent },
) {
  const frac = clampFraction(snap.lowestRemaining);
  const barColor = healthColor(t, frac);
  const accountTag = formatAccountTag(snap.account);
  const creditsTag = formatCreditsTag(provider.id, snap.credits);
  const detailLeft = [compactBucketLine(snap), creditsTag].filter(Boolean).join(" · ");
  const detailRight = snap.nextResetMs
    ? `resets ${formatDuration(snap.nextResetMs - view.now)}`
    : "fresh";
  const pace = estimateBurnEta(historyMap[entry.key], frac, snap.nextResetMs, view.now);
  const title = showProviderName ? provider.shortName : formatEntryTitle(entry, snap, false);
  const incidentBadge = showProviderName ? renderIncidentBadge(t, incident) : null;
  const runBadge = showProviderName ? renderRunningBadge(t, runningCount) : null;
  const backoffBadge = renderBackoffBadge(t, backoff, view.now);

  return v_flex()
    .id(`hover-row-${entry.key}`)
    .pl(indent ? 8 : 0)
    .gap(2)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          h_flex()
            .flex_1()
            .min_w(0)
            .gap(5)
            .items_center()
            .child(div().size(indent ? 5 : 6).rounded_full().flex_none().bg(barColor))
            .child(
              div()
                .flex_none()
                .text_size(indent ? 11 : 11.5)
                .font_medium()
                .text_color(t.foreground)
                .child(title),
            )
            .when(Boolean(isActive), (el) =>
              el.child(
                div()
                  .flex_none()
                  .px(4)
                  .py(1)
                  .rounded(4)
                  .bg(t.selected)
                  .text_size(9.5)
                  .font_medium()
                  .text_color(t.foreground)
                  .child("active"),
              ),
            )
            .when(Boolean(runBadge), (el) => el.child(runBadge))
            .when(Boolean(incidentBadge), (el) => el.child(incidentBadge))
            .when(Boolean(backoffBadge), (el) => el.child(backoffBadge))
            .when(Boolean(accountTag), (el) =>
              el.child(div().text_size(10).text_color(t.dim).truncate().child(accountTag)),
            ),
        )
        .child(
          div()
            .flex_none()
            .text_size(indent ? 11 : 11.5)
            .font_semibold()
            .text_color(barColor)
            .child(snap.summary),
        ),
    )
    .child(
      h_flex()
        .pl(12)
        .items_center()
        .justify_between()
        .gap(8)
        .text_size(10)
        .child(div().text_color(t.muted).truncate().child(detailLeft))
        .child(div().flex_none().text_color(t.dim).child(detailRight)),
    )
    .when(Boolean(pace), (el) =>
      el.child(
        div()
          .pl(12)
          .text_size(9.5)
          .text_color(pace.willDepleteBeforeReset ? t.blocked : t.dim)
          .child(pace.label),
      ),
    );
}

function renderHoverCardContent(view, t, machine, groups, activeAgentId) {
  const historyMap = view.readHistory();
  const health = view.readHealthMap()[machineStorageKey(machine)] || null;
  const incidents = view.readIncidentsMap();
  const backoffs = view.readBackoffs();
  const runningCounts = view.runningAgentsByProvider();
  const healthLine = formatHealthLine(health);

  let newestAt = 0;
  for (const g of groups) {
    for (const { snap } of g.live) {
      if (snap?.fetchedAt && snap.fetchedAt > newestAt) newestAt = snap.fetchedAt;
    }
  }
  const meta = [machineName(machine), newestAt ? formatRelativeAge(newestAt, view.now) : null]
    .filter(Boolean)
    .join(" · ");

  return v_flex()
    .w(324)
    .px(11)
    .py(9)
    .gap(8)
    .rounded(8)
    .bg(t.popover)
    .border(1)
    .border_color(t.border)
    .shadow_md()
    .text_color(t.foreground)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .pb(5)
        .border_b(1)
        .border_color(t.border)
        .child(div().text_size(11.5).font_semibold().text_color(t.foreground).child("AI Usage"))
        .child(div().text_size(10).text_color(t.dim).truncate().child(meta)),
    )
    .child(
      v_flex()
        .gap(8)
        .children(
          groups.map((g) => {
            const isActive = g.provider.id === activeAgentId;
            const inc = incidents[g.provider.id] || null;
            const runCnt = runningCounts[g.provider.id] || 0;

            if (g.live.length === 1) {
              const { entry, snap } = g.live[0];
              return renderHoverAccountRow(
                view,
                t,
                g.provider,
                entry,
                snap,
                historyMap,
                inc,
                runCnt,
                backoffs[entry.key],
                { isActive, showProviderName: true, indent: false },
              );
            }

            const incBadge = renderIncidentBadge(t, inc);
            const runBadge = renderRunningBadge(t, runCnt);
            return v_flex()
              .id(`hover-group-${g.provider.id}`)
              .gap(5)
              .child(
                h_flex()
                  .items_center()
                  .justify_between()
                  .gap(6)
                  .child(
                    h_flex()
                      .gap(5)
                      .items_center()
                      .child(
                        div()
                          .text_size(11.5)
                          .font_semibold()
                          .text_color(t.foreground)
                          .child(g.provider.shortName),
                      )
                      .when(isActive, (el) =>
                        el.child(
                          div()
                            .px(4)
                            .py(1)
                            .rounded(4)
                            .bg(t.selected)
                            .text_size(9.5)
                            .font_medium()
                            .text_color(t.foreground)
                            .child("active"),
                        ),
                      )
                      .when(Boolean(runBadge), (el) => el.child(runBadge))
                      .when(Boolean(incBadge), (el) => el.child(incBadge)),
                  )
                  .child(
                    div()
                      .text_size(10)
                      .text_color(t.dim)
                      .child(`${g.live.length} accounts`),
                  ),
              )
              .children(
                g.live.map(({ entry, snap }) =>
                  renderHoverAccountRow(
                    view,
                    t,
                    g.provider,
                    entry,
                    snap,
                    historyMap,
                    null,
                    0,
                    backoffs[entry.key],
                    { isActive: false, showProviderName: false, indent: true },
                  ),
                ),
              );
          }),
        ),
    )
    .when(Boolean(healthLine), (el) =>
      el.child(
        h_flex()
          .pt(5)
          .border_t(1)
          .border_color(t.border)
          .items_center()
          .justify_between()
          .text_size(9.5)
          .text_color(t.dim)
          .child(div().truncate().child(healthLine)),
      ),
    );
}

export function renderBarView(view, t, machine, snapshots) {
  const groups = view.barProviderGroups(machine, snapshots);

  if (groups.length === 0) {
    return h_flex()
      .id("ai-usage-bar-root")
      .size_full()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border);
  }

  const prefs = view.readPrefs();
  const threshold = prefs.alertThreshold;
  const density = prefs.barDensity;
  const activeAgentId = view.activeAgentProviderId();
  const incidents = view.readIncidentsMap();
  const historyMap = view.readHistory();
  const shownGroups =
    density === "minimal"
      ? [view.selectMinimalBarGroup(groups, activeAgentId)].filter(Boolean)
      : groups;
  const focusCtx = view.focusedAgentContext();
  const focusCtxColor = focusCtx
    ? focusCtx.ctx.level === "critical" || focusCtx.ctx.level === "warning"
      ? t.blocked
      : t.muted
    : t.dim;

  const trigger = h_flex()
    .id("ai-usage-bar-trigger")
    .h(27)
    .px(10)
    .gap(10)
    .items_center()
    .justify_end()
    .when(Boolean(focusCtx), (el) =>
      el
        .child(
          h_flex()
            .id("bar-focused-ctx")
            .h(19)
            .px(6)
            .gap(4)
            .items_center()
            .rounded(4)
            .bg(t.surface)
            .border(1)
            .border_color(focusCtx.ctx.level === "critical" || focusCtx.ctx.level === "warning" ? t.blocked : t.border)
            .child(div().size(5).rounded_full().flex_none().bg(focusCtxColor))
            .child(
              div()
                .text_size(10.5)
                .font_medium()
                .text_color(focusCtxColor)
                .child(focusCtx.ctx.label),
            )
            .when(Boolean(focusCtx.cache), (el2) =>
              el2.child(
                div()
                  .text_size(10)
                  .text_color(t.muted)
                  .child(`· ${focusCtx.cache.shortLabel}`),
              ),
            ),
        )
        .child(div().w(1).h(12).bg(t.border)),
    )
    .children(
      shownGroups.map((g) => {
        const bestFrac = g.summary.maxFrac;
        const allLow = threshold > 0 && bestFrac <= threshold;
        const isActive = g.provider.id === activeAgentId && density !== "minimal";
        const inc = incidents[g.provider.id];
        const hasIncident = Boolean(inc && inc.indicator && inc.indicator !== "none");
        const bestLevel = healthLevel(bestFrac);
        const dotColor = hasIncident ? t.blocked : healthColor(t, bestFrac);
        const valColor =
          hasIncident || bestLevel !== "good"
            ? t.blocked
            : isActive
              ? t.foreground
              : t.muted;
        const hasReset = Boolean(g.summary.soonestReset && g.summary.soonestReset > view.now);
        // Every account will run dry before its reset: say when, in place of the reset countdown.
        const forecast = groupDepletionForecast(g.live, historyMap, view.now);
        const inlineReset = forecast
          ? `· out ~${formatDuration(forecast.etaMs)}`
          : hasReset && (density === "detailed" || allLow)
            ? `· ${formatDuration(g.summary.soonestReset - view.now)}`
            : "";

        return h_flex()
          .id(`bar-item-${g.provider.id}`)
          .gap(4)
          .items_center()
          .when(isActive, (el) => el.px(5).h(20).rounded(4).bg(t.selected))
          .child(div().size(5).rounded_full().flex_none().bg(dotColor))
          .child(
            div()
              .text_size(11)
              .text_color(isActive ? t.foreground : t.dim)
              .when(isActive, (el) => el.font_medium())
              .child(g.provider.code),
          )
          .child(div().text_size(11).font_medium().text_color(valColor).child(g.summary.text))
          .when(Boolean(inlineReset), (el) =>
            el.child(
              div()
                .text_size(10)
                .text_color(
                  forecast && (hasIncident || bestLevel !== "good")
                    ? t.blocked
                    : allLow
                      ? dotColor
                      : t.dim,
                )
                .child(inlineReset),
            ),
          );
      }),
    );

  return h_flex()
    .id("ai-usage-bar-root")
    .size_full()
    .items_center()
    .justify_end()
    .bg(t.chrome)
    .border_t(1)
    .border_l(1)
    .border_color(t.border)
    .child(
      HoverCard.new("ai-usage-bar-hover")
        .anchor("bottom_right")
        .open_delay(120)
        .close_delay(180)
        .trigger(trigger)
        .content(renderHoverCardContent(view, t, machine, groups, activeAgentId)),
    );
}
