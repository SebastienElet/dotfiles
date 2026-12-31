// Shared reusable GPUI components for AI Usage Monitor.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  clampFraction,
  formatPercent,
  formatDuration,
  formatResetClock,
  formatTokensCompact,
  buildSparkline,
  computeDailyBurn,
  computeWindowPace,
  formatWeeklyAllowance,
  healthColor,
  windowLabel,
  machineName,
  identitiesShown,
  redactText,
} from "../format.js";
import { LOCAL_BASELINE_OPTIONS } from "../providers/localLlmSavings.js";

export function compactBucketLine(snap) {
  if (!snap || !Array.isArray(snap.groups)) return "";
  const parts = [];
  for (const g of snap.groups) {
    for (const b of g.buckets || []) {
      const tag =
        b.window === "5h"
          ? "5h"
          : b.window === "weekly"
            ? "7d"
            : b.window === "daily"
              ? "24h"
              : b.window === "monthly"
                ? "30d"
                : b.window === "plan"
                  ? "Plan"
                  : b.window;
      parts.push(`${tag} ${formatPercent(b.remainingFraction)}`);
      if (parts.length >= 3) break;
    }
    if (parts.length >= 3) break;
  }
  return parts.join(" · ");
}

export function formatHealthLine(health) {
  if (!health) return "";
  const parts = [];
  if (health.cpu && typeof health.cpu.pct === "number") {
    parts.push(`CPU ${health.cpu.pct}%`);
  }
  if (health.mem && typeof health.mem.pct === "number") {
    const gb =
      health.mem.usedGb && health.mem.totalGb
        ? ` (${health.mem.usedGb}/${Math.round(health.mem.totalGb)}G)`
        : "";
    parts.push(`RAM ${health.mem.pct}%${gb}`);
  }
  if (health.disk && typeof health.disk.pct === "number") {
    parts.push(`Disk ${health.disk.pct}%`);
  }
  if (health.swap && typeof health.swap.usedGb === "number" && health.swap.usedGb >= 0.2) {
    parts.push(`Swap ${health.swap.usedGb}G`);
  }
  if (health.tailscale?.connected || health.tailscale?.ip) {
    parts.push(identitiesShown() && health.tailscale.ip ? `TS ${health.tailscale.ip}` : "TS on");
  }
  return parts.join(" · ");
}

/**
 * Picks the target remaining fraction and reset timestamp for the bottom bar
 * according to the user's selected window lane ("min" | "5h" | "weekly").
 */
export function selectWindowMetric(snap, barWindow = "min") {
  if (!snap) return { frac: 1, resetMs: null, summary: "—" };
  if (barWindow === "5h" || barWindow === "weekly") {
    let found = null;
    for (const g of snap.groups || []) {
      for (const b of g.buckets || []) {
        if (b.window === barWindow) {
          if (!found || b.remainingFraction < found.remainingFraction) {
            found = b;
          }
        }
      }
    }
    if (found) {
      const frac = clampFraction(found.remainingFraction);
      return { frac, resetMs: found.resetMs || null, summary: formatPercent(frac) };
    }
  }
  return {
    frac: clampFraction(snap.lowestRemaining),
    resetMs: snap.nextResetMs || null,
    summary: snap.summary || formatPercent(snap.lowestRemaining),
  };
}

export function renderStatCard(t, id, label, value, sub, valueColor) {
  return v_flex()
    .id(id)
    .flex_1()
    .min_w(0)
    .p(10)
    .gap(3)
    .rounded(8)
    .bg(t.surface)
    .border(1)
    .border_color(t.border)
    .child(div().text_size(10).font_medium().text_color(t.dim).truncate().child(label))
    .child(
      div()
        .text_size(17)
        .font_semibold()
        .text_color(valueColor || t.foreground)
        .truncate()
        .child(value),
    )
    .when(Boolean(sub), (el) =>
      el.child(div().text_size(10).text_color(t.muted).truncate().child(sub)),
    );
}

export function renderLaunchButton(view, t, id, provider, entry, label = "Launch") {
  const stop = (_e, cx) => cx.stop_propagation();
  if (!provider?.launchCmd) return null;
  return div()
    .id(id)
    .px(7)
    .h(22)
    .flex()
    .items_center()
    .rounded(5)
    .border(1)
    .border_color(t.border)
    .bg(t.raised)
    .text_size(10.5)
    .text_color(t.foreground)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover).border_color(t.accent))
    .on_mouse_down("left", stop)
    .on_click(() => view.launchAccount(provider, entry))
    .child(label);
}

export function renderIncidentBadge(t, incident) {
  if (!incident || !incident.indicator || incident.indicator === "none") return null;
  const severe = incident.indicator === "major" || incident.indicator === "critical";
  const col = severe ? t.blocked : t.working;
  const text = severe ? "Outage" : "Degraded";
  return div()
    .flex_none()
    .px(5)
    .py(1)
    .rounded(4)
    .bg(t.raised)
    .border(1)
    .border_color(col)
    .text_size(9.5)
    .font_semibold()
    .text_color(col)
    .child(text);
}

export function renderRunningBadge(t, count) {
  if (!count || count <= 0) return null;
  return div()
    .flex_none()
    .px(5)
    .py(1)
    .rounded(4)
    .bg(t.selected)
    .text_size(9.5)
    .font_medium()
    .text_color(count >= 3 ? t.working : t.accent)
    .child(`${count} running`);
}

export function renderBackoffBadge(t, backoff, now) {
  if (!backoff || !backoff.untilMs || backoff.untilMs <= now) return null;
  return div()
    .flex_none()
    .px(5)
    .py(1)
    .rounded(4)
    .bg(t.raised)
    .border(1)
    .border_color(t.working)
    .text_size(9.5)
    .text_color(t.working)
    .child(`429 · retry ${formatDuration(backoff.untilMs - now)}`);
}

export function renderSwitchBanner(view, t, suggestion, multiMachine) {
  if (!suggestion) return null;
  const { low, alternatives } = suggestion;
  const showEmails = view.readPrefs().showEmails;
  const entryTag = (entry) => (showEmails ? entry.label : entry.alias);
  const lowTag = entryTag(low.entry);
  const lowTitle = `${low.provider.shortName}${
    lowTag ? ` ${lowTag}` : multiMachine ? ` (${machineName(low.entry.machine)})` : ""
  }`;
  const resetPart =
    low.snap.nextResetMs && low.snap.nextResetMs > view.now
      ? ` · resets in ${formatDuration(low.snap.nextResetMs - view.now)}`
      : "";
  const altDesc = alternatives
    .map((a) => {
      const tag = entryTag(a.entry);
      const name = `${a.provider.shortName}${
        tag ? ` ${tag}` : multiMachine ? ` (${machineName(a.entry.machine)})` : ""
      }`;
      return `${name} ${a.snap.summary}`;
    })
    .join(" · ");

  return v_flex()
    .id("switch-suggestion")
    .p(10)
    .gap(7)
    .rounded(9)
    .bg(t.surface)
    .border(1)
    .border_color(t.working)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          div()
            .text_size(11.5)
            .font_semibold()
            .text_color(t.working)
            .truncate()
            .child(`${lowTitle} at ${low.snap.summary}${resetPart}`),
        )
        .child(
          h_flex()
            .gap(8)
            .flex_none()
            .items_center()
            .child(div().text_size(10).text_color(t.dim).child("Switch suggestion"))
            .child(
              div()
                .id(`switch-dismiss-${low.entry.key}`)
                .px(6)
                .h(20)
                .flex()
                .items_center()
                .rounded(5)
                .text_size(10.5)
                .text_color(t.muted)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click((_e, cx) => view.dismissSwitch(low, cx))
                .child("Dismiss"),
            ),
        ),
    )
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .child(div().text_size(11).text_color(t.muted).truncate().child(`Ready: ${altDesc}`))
        .child(
          h_flex()
            .gap(5)
            .flex_none()
            .children(
              alternatives
                .map((a) =>
                  renderLaunchButton(
                    view,
                    t,
                    `switch-launch-${a.entry.key}`,
                    a.provider,
                    a.entry,
                    `Open ${(showEmails ? a.entry.label : a.entry.alias) || a.provider.shortName}`,
                  ),
                )
                .filter(Boolean),
            ),
        ),
    );
}

export function renderSparkline(t, idPrefix, history, currentFrac, now) {
  const spark = buildSparkline(history, currentFrac, now, 24);
  const dailyBurn = computeDailyBurn(history, currentFrac, now);
  const barMaxPx = 22;
  const rightParts = [];
  if (dailyBurn > 0) rightParts.push(`Today -${dailyBurn}%`);
  if (spark.hasHistory) rightParts.push(`${spark.minPct}%–${spark.maxPct}%`);
  const rightText = rightParts.length > 0 ? rightParts.join(" · ") : "Collecting hourly samples";

  return v_flex()
    .id(`sparkline-${idPrefix}`)
    .p(8)
    .gap(5)
    .rounded(8)
    .bg(t.background)
    .border(1)
    .border_color(t.border)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .text_size(10)
        .child(div().font_medium().text_color(t.muted).child("24h Quota Timeline"))
        .child(div().text_color(t.dim).child(rightText)),
    )
    .child(
      h_flex()
        .w_full()
        .h(barMaxPx)
        .gap(2)
        .items_end()
        .children(
          spark.slots.map((slot, i) => {
            const hPx = slot.hasData
              ? Math.max(3, Math.round(clampFraction(slot.frac) * barMaxPx))
              : 2;
            const col = slot.hasData ? healthColor(t, slot.frac) : t.border;
            return div().id(`sp-${idPrefix}-${i}`).flex_1().h(hPx).rounded(2).bg(col);
          }),
        ),
    )
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .text_size(9.5)
        .text_color(t.dim)
        .child("24h ago")
        .child("now"),
    );
}

export function renderBucket(t, scopeId, bucket, now) {
  const frac = clampFraction(bucket.remainingFraction);
  const pctNum = Math.round(frac * 100);
  const usedPct = Math.max(0, 100 - pctNum);
  const barColor = healthColor(t, frac);
  const pace = computeWindowPace(bucket.window, frac, bucket.resetMs, now);
  const dailyAllowance = formatWeeklyAllowance(bucket.window, frac, bucket.resetMs, now);
  const paceColor =
    pace?.status === "fast" ? t.working : pace?.status === "ahead" ? t.done : t.dim;
  const rightMeta = [dailyAllowance, pace?.label].filter(Boolean).join(" · ");
  const resetText = bucket.resetMs
    ? `Resets in ${formatDuration(bucket.resetMs - now)} (${formatResetClock(bucket.resetMs, now)})`
    : bucket.description
      ? bucket.description
      : frac >= 0.999
        ? "Full — rolling window starts on first use"
        : "Reset time pending";

  return v_flex()
    .id(`bucket-${scopeId}-${bucket.id}`)
    .gap(5)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          div()
            .text_size(12)
            .font_medium()
            .text_color(t.foreground)
            .child(windowLabel(bucket.window, bucket.name)),
        )
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(div().text_size(11).text_color(t.dim).child(`${usedPct}% used`))
            .child(
              div()
                .text_size(12.5)
                .font_semibold()
                .text_color(barColor)
                .child(formatPercent(frac)),
            ),
        ),
    )
    .child(
      h_flex()
        .relative()
        .w_full()
        .h(7)
        .rounded_full()
        .bg(t.border)
        .overflow_hidden()
        .when(pctNum > 0, (el) =>
          el.child(div().h_full().w(`${pctNum}%`).rounded_full().bg(barColor)),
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
    )
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .text_size(11)
        .child(div().text_color(t.muted).truncate().child(resetText))
        .when(Boolean(rightMeta), (el) =>
          el.child(div().flex_none().text_size(10).text_color(paceColor).child(rightMeta)),
        ),
    );
}

export function renderGroupCard(t, scopePrefix, group, now) {
  const cleanModels = (group.description || "").replace(/^Models within this group:\s*/i, "");
  return v_flex()
    .id(`group-${scopePrefix}-${group.id}`)
    .p(12)
    .gap(12)
    .rounded(10)
    .bg(t.surface)
    .border(1)
    .border_color(t.border)
    .child(
      v_flex()
        .gap(3)
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(8)
            .child(
              div()
                .text_size(13)
                .font_semibold()
                .text_color(t.foreground)
                .child(group.name),
            )
            .child(
              div()
                .px(7)
                .py(2)
                .rounded_full()
                .bg(t.raised)
                .border(1)
                .border_color(t.border)
                .text_size(10.5)
                .font_medium()
                .text_color(healthColor(t, group.lowestRemaining))
                .child(`${formatPercent(group.lowestRemaining)} min`),
            ),
        )
        .when(Boolean(cleanModels), (el) =>
          el.child(div().text_size(11).text_color(t.dim).child(redactText(cleanModels))),
        ),
    )
    .child(
      v_flex()
        .gap(10)
        .children(group.buckets.map((b) => renderBucket(t, `${scopePrefix}-${group.id}`, b, now))),
    );
}

export function renderLocalLlmSavingsCard(
  view,
  t,
  savings,
  { idPrefix = "ov", title = "LOCAL LLM SAVINGS", emptyHint = null } = {},
) {
  const stop = (_e, cx) => cx.stop_propagation();
  const baseline = view.readPrefs().localLlmBaseline || "auto";
  const currentOpt =
    LOCAL_BASELINE_OPTIONS.find((o) => o.id === baseline) || LOCAL_BASELINE_OPTIONS[0];

  const cycleBaseline = (_e, cx) => {
    const idx = LOCAL_BASELINE_OPTIONS.findIndex((o) => o.id === baseline);
    const next = LOCAL_BASELINE_OPTIONS[(idx + 1) % LOCAL_BASELINE_OPTIONS.length];
    view.updatePrefs({ localLlmBaseline: next.id });
    cx.notify();
  };

  if (!savings || !savings.week || savings.week.tokens <= 0) {
    if (!emptyHint) return null;
    return v_flex()
      .id(`${idPrefix}-local-llm-empty`)
      .p(10)
      .gap(4)
      .rounded(8)
      .bg(t.surface)
      .border(1)
      .border_color(t.border)
      .child(div().text_size(10).font_medium().text_color(t.dim).child(title))
      .child(div().text_size(10.5).text_color(t.muted).child(emptyHint));
  }

  // OpenRouter routes are only priced when a live models.dev list matched at least
  // one of the local models.
  const orPriced = Boolean(savings.openRouter?.available && savings.openRouter.weekTokens > 0);
  const orUnmatched = orPriced ? Math.max(0, savings.openRouter.localModels - savings.openRouter.pricedModels) : 0;

  const todayInOut =
    savings.today.tokens > 0
      ? `${formatTokensCompact(savings.today.tokens)} tok (${formatTokensCompact(savings.today.input)} in / ${formatTokensCompact(savings.today.output)} out)`
      : `${savings.week.turns} turns this week`;

  return v_flex()
    .id(`${idPrefix}-local-llm-savings`)
    .p(10)
    .gap(7)
    .rounded(8)
    .bg(t.surface)
    .border(1)
    .border_color(t.border)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .child(div().text_size(10).font_medium().text_color(t.dim).child(title))
        .child(
          div()
            .id(`${idPrefix}-local-llm-baseline`)
            .px(6)
            .py(1)
            .rounded(4)
            .bg(t.raised)
            .border(1)
            .border_color(baseline === "auto" ? t.border : t.accent)
            .text_size(9.5)
            .text_color(baseline === "auto" ? t.muted : t.foreground)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_mouse_down("left", stop)
            .on_click(cycleBaseline)
            .child(`vs ${currentOpt.label}`),
        ),
    )
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          v_flex()
            .gap(1)
            .child(
              div()
                .text_size(13)
                .font_semibold()
                .text_color(t.done)
                .child(`$${savings.today.savedUsd.toFixed(2)} saved today`),
            )
            .child(div().text_size(10).text_color(t.muted).child(todayInOut)),
        )
        .child(
          v_flex()
            .items_end()
            .gap(1)
            .child(
              div()
                .text_size(13)
                .font_semibold()
                .text_color(t.done)
                .child(`$${savings.week.savedUsd.toFixed(2)} / 7d`),
            )
            .child(
              div()
                .text_size(10)
                .text_color(t.dim)
                .child(
                  `MTD $${savings.month.savedUsd.toFixed(2)} · ${formatTokensCompact(savings.week.tokens)} tok`,
                ),
            ),
        ),
    )
    .when(Boolean(orPriced), (el) =>
      el.child(
        div()
          .id(`${idPrefix}-local-llm-openrouter`)
          .text_size(10)
          .text_color(t.muted)
          .child(
            baseline === "openrouter"
              ? `Priced on OpenRouter routes · ${savings.openRouter.pricedModels} of ${savings.openRouter.localModels} models matched` +
                (orUnmatched > 0 ? ` · ${orUnmatched} priced vs a cloud tier` : "")
              : `On OpenRouter routes: $${savings.openRouter.weekUsd.toFixed(2)} / 7d` +
                (savings.openRouter.todayUsd > 0 ? ` · $${savings.openRouter.todayUsd.toFixed(2)} today` : "") +
                ` · ${savings.openRouter.pricedModels} of ${savings.openRouter.localModels} models matched`,
          ),
      ),
    )
    .when(
      Boolean(savings.openRouter?.catalogAvailable) && savings.openRouter.pricedModels === 0,
      (el) =>
        el.child(
          div()
            .id(`${idPrefix}-local-llm-openrouter-none`)
            .text_size(10)
            .text_color(t.dim)
            .child("None of these models matched an OpenRouter route; savings use cloud tiers."),
        ),
    )
    .when((savings.models || []).length > 0, (el) =>
      el.child(
        v_flex()
          .pt(5)
          .border_t(1)
          .border_color(t.border)
          .gap(4)
          .children(
            savings.models.slice(0, 5).map((m, i) =>
              h_flex()
                .id(`${idPrefix}-llm-mod-${i}`)
                .items_center()
                .justify_between()
                .gap(8)
                .text_size(10.5)
                .child(
                  h_flex()
                    .flex_1()
                    .min_w(0)
                    .gap(5)
                    .items_center()
                    .child(
                      div()
                        .font_medium()
                        .text_color(t.foreground)
                        .truncate()
                        .child(m.model),
                    )
                    .child(
                      div()
                        .flex_none()
                        .px(4)
                        .py(1)
                        .rounded(4)
                        .bg(t.background)
                        .text_size(9)
                        .text_color(t.dim)
                        .child(m.runtime),
                    )
                    .when(Boolean(m.openRouter), (row) =>
                      row.child(
                        div()
                          .flex_none()
                          .max_w(120)
                          .truncate()
                          .text_size(9)
                          .text_color(t.dim)
                          .child(m.openRouter.id),
                      ),
                    ),
                )
                .child(
                  div()
                    .flex_none()
                    .text_color(t.done)
                    .child(
                      `${formatTokensCompact(m.week.tokens)} · saved $${m.week.savedUsd.toFixed(2)} vs ${m.benchmark.shortLabel}`,
                    ),
                ),
            ),
          ),
      ),
    )
    .when((savings.cloudComparisonWeek || []).length > 0, (el) =>
      el.child(
        h_flex()
          .pt(5)
          .border_t(1)
          .border_color(t.border)
          .gap(5)
          .flex_wrap()
          .items_center()
          .child(div().text_size(9.5).text_color(t.dim).child("7d if on cloud:"))
          .children(
            savings.cloudComparisonWeek.map((cmp) => {
              const selected = baseline === cmp.id;
              return div()
                .id(`${idPrefix}-llm-cmp-${cmp.id}`)
                .px(6)
                .py(1)
                .rounded(4)
                .bg(selected ? t.selected : t.background)
                .border(1)
                .border_color(selected ? t.accent : t.border)
                .text_size(9.5)
                .text_color(selected ? t.foreground : t.muted)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => {
                  view.updatePrefs({ localLlmBaseline: selected ? "auto" : cmp.id });
                  cx.notify();
                })
                .child(`${cmp.label} $${cmp.savedUsd.toFixed(2)}`);
            }),
          ),
      ),
    );
}
