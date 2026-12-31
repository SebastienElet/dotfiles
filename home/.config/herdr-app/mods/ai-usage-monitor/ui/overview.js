// "All" Overview dashboard view: switch suggestions, incident alerts, live cards,
// local token/model/project ROI, monthly plan ROI meter, JSON/CSV export, and host health.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { formatEntryTitle, machineStorageKey } from "../providers/accounts.js";
import {
  clampFraction,
  formatPercent,
  formatDuration,
  formatResetClock,
  formatAccountTag,
  formatCreditsTag,
  formatTokensCompact,
  buildActivityHeatmap,
  estimateBurnEta,
  findSwitchSuggestion,
  switchAlternatives,
  healthColor,
  machineName,
  redactText,
  identitiesShown,
} from "../format.js";
import {
  compactBucketLine,
  formatHealthLine,
  renderStatCard,
  renderLaunchButton,
  renderIncidentBadge,
  renderRunningBadge,
  renderBackoffBadge,
  renderSwitchBanner,
  renderLocalLlmSavingsCard,
} from "./components.js";
import { renderAgentsCard } from "./agents.js";

function renderIncidentAlertBanner(t, activeIncidents) {
  if (!activeIncidents.length) return null;
  const severe = activeIncidents.some(
    (x) => x.incident.indicator === "major" || x.incident.indicator === "critical",
  );
  const col = severe ? t.blocked : t.working;
  return v_flex()
    .id("incident-banner")
    .p(10)
    .gap(4)
    .rounded(9)
    .bg(t.surface)
    .border(1)
    .border_color(col)
    .child(
      div()
        .text_size(11.5)
        .font_semibold()
        .text_color(col)
        .child(severe ? "Upstream Provider Outage" : "Upstream Provider Degraded"),
    )
    .children(
      activeIncidents.map(({ provider, incident }) =>
        div()
          .id(`inc-line-${provider.id}`)
          .text_size(10.5)
          .text_color(t.muted)
          .child(`${provider.name}: ${incident.description || incident.indicator}`),
      ),
    );
}

function renderLocalTokensCard(view, t, localTokens, activeRepoMatch, prefs) {
  const stop = (_e, cx) => cx.stop_propagation();
  const budget = prefs.monthlyBudgetUsd || 0;
  const mtdUsd = localTokens.month?.costUsd || 0;
  const roiRatio = budget > 0 ? mtdUsd / budget : 0;
  const budgetPct = budget > 0 ? Math.min(100, Math.round((mtdUsd / budget) * 100)) : 0;
  const heatmap = buildActivityHeatmap(localTokens.daily, 28);
  const heatColor = (lvl) => {
    if (lvl >= 4) return t.done;
    if (lvl === 3) return t.accent;
    if (lvl === 2) return t.blue || t.accent;
    if (lvl === 1) return t.muted;
    return t.border;
  };

  return v_flex()
    .id("ov-local-roi")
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
        .child(
          div()
            .text_size(10)
            .font_medium()
            .text_color(t.dim)
            .child("LOCAL TOKENS & API-EQUIVALENT ROI"),
        )
        .child(
          h_flex()
            .gap(5)
            .items_center()
            .child(
              div()
                .text_size(10)
                .text_color(t.done)
                .child(
                  localTokens.week.cacheSavedUsd >= 0.5
                    ? `${localTokens.week.cacheHitPct}% cache · saved $${localTokens.week.cacheSavedUsd.toFixed(0)}`
                    : `${localTokens.week.cacheHitPct}% cache`,
                ),
            )
            .child(
              div()
                .id("export-wrapped-btn")
                .px(5)
                .py(1)
                .rounded(4)
                .bg(t.raised)
                .border(1)
                .border_color(t.border)
                .text_size(9.5)
                .text_color(t.muted)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => view.copyWeeklyWrapped(cx))
                .child("Wrapped"),
            )
            .child(
              div()
                .id("export-json-btn")
                .px(5)
                .py(1)
                .rounded(4)
                .bg(t.raised)
                .border(1)
                .border_color(t.border)
                .text_size(9.5)
                .text_color(t.muted)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => view.exportReport("json", cx))
                .child("JSON"),
            )
            .child(
              div()
                .id("export-csv-btn")
                .px(5)
                .py(1)
                .rounded(4)
                .bg(t.raised)
                .border(1)
                .border_color(t.border)
                .text_size(9.5)
                .text_color(t.muted)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => view.exportReport("csv", cx))
                .child("CSV"),
            ),
        ),
    )
    .when(Boolean(view.exportStatusMsg), (el) =>
      el.child(div().text_size(10).text_color(t.done).child(redactText(view.exportStatusMsg))),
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
                .text_color(t.foreground)
                .child(`$${localTokens.today.costUsd.toFixed(2)} today`),
            )
            .child(
              div()
                .text_size(10)
                .text_color(t.muted)
                .child(
                  `${formatTokensCompact(localTokens.today.tokens)} tok · ${localTokens.today.turns} turns`,
                ),
            ),
        )
        .child(
          v_flex()
            .items_end()
            .gap(1)
            .child(
              div()
                .text_size(13)
                .font_semibold()
                .text_color(t.muted)
                .child(`$${localTokens.week.costUsd.toFixed(2)} / 7d`),
            )
            .child(
              div()
                .text_size(10)
                .text_color(t.dim)
                .child(`MTD $${mtdUsd.toFixed(2)}`),
            ),
        ),
    )
    .when(budget > 0, (el) =>
      el.child(
        v_flex()
          .gap(4)
          .pt(4)
          .border_t(1)
          .border_color(t.border)
          .child(
            h_flex()
              .items_center()
              .justify_between()
              .text_size(10)
              .child(
                div()
                  .text_color(t.muted)
                  .child(`Monthly ROI vs $${budget} plan`),
              )
              .child(
                div()
                  .font_semibold()
                  .text_color(roiRatio >= 1 ? t.done : t.foreground)
                  .child(`${roiRatio.toFixed(1)}× value (${budgetPct}%)`),
              ),
          )
          .child(
            h_flex()
              .w_full()
              .h(4)
              .rounded_full()
              .bg(t.border)
              .overflow_hidden()
              .when(budgetPct > 0, (el2) =>
                el2.child(
                  div()
                    .h_full()
                    .w(`${budgetPct}%`)
                    .rounded_full()
                    .bg(roiRatio >= 1 ? t.done : t.accent),
                ),
              ),
          ),
      ),
    )
    .when(Boolean(heatmap), (el) =>
      el.child(
        v_flex()
          .id("ov-activity-heatmap")
          .gap(4)
          .pt(5)
          .border_t(1)
          .border_color(t.border)
          .child(
            h_flex()
              .items_center()
              .justify_between()
              .text_size(9.5)
              .child(
                div()
                  .text_color(t.dim)
                  .child(
                    `28d activity · ${heatmap.activeDays} active day${heatmap.activeDays === 1 ? "" : "s"}${heatmap.streakDays >= 2 ? ` · ${heatmap.streakDays}d streak` : ""}`,
                  ),
              )
              .when(Boolean(heatmap.peakDay && heatmap.peakDay.costUsd > 0), (el2) =>
                el2.child(
                  div()
                    .text_color(t.muted)
                    .child(`peak $${heatmap.peakDay.costUsd.toFixed(2)}`),
                ),
              ),
          )
          .child(
            h_flex()
              .w_full()
              .h(22)
              .gap(2)
              .items_end()
              .children(
                heatmap.cells.map((cell, i) =>
                  h_flex()
                    .id(`hm-day-${i}`)
                    .flex_1()
                    .h_full()
                    .items_end()
                    .child(
                      div()
                        .w_full()
                        .h(cell.heightPct > 0 ? `${cell.heightPct}%` : 2)
                        .rounded(2)
                        .bg(heatColor(cell.level)),
                    ),
                ),
              ),
          ),
      ),
    )
    .when(Boolean(activeRepoMatch && activeRepoMatch.todayTokens > 0), (el) =>
      el.child(
        h_flex()
          .px(7)
          .py(4)
          .rounded(6)
          .bg(t.background)
          .border(1)
          .border_color(t.border)
          .items_center()
          .justify_between()
          .gap(8)
          .text_size(10.5)
          .child(
            div()
              .text_color(t.foreground)
              .font_medium()
              .truncate()
              .child(identitiesShown() ? `This repo (${activeRepoMatch.name}) today` : "This repo today"),
          )
          .child(
            div()
              .flex_none()
              .text_color(t.accent)
              .child(
                `$${activeRepoMatch.todayUsd.toFixed(2)} · ${formatTokensCompact(activeRepoMatch.todayTokens)} tok`,
              ),
          ),
      ),
    )
    .when((localTokens.topModels || []).length > 0, (el) =>
      el.child(
        h_flex()
          .pt(5)
          .border_t(1)
          .border_color(t.border)
          .gap(5)
          .flex_wrap()
          .items_center()
          .child(div().text_size(10).text_color(t.dim).child("Models 7d:"))
          .children(
            localTokens.topModels.map((m, i) =>
              div()
                .id(`roi-mod-${i}`)
                .px(6)
                .py(1)
                .rounded(4)
                .bg(t.background)
                .border(1)
                .border_color(t.border)
                .text_size(10)
                .text_color(t.muted)
                .child(`${redactText(m.model)} $${m.costUsd.toFixed(2)}`),
            ),
          ),
      ),
    )
    .when((localTokens.topProjects || []).length > 0, (el) =>
      el.child(
        h_flex()
          .pt(4)
          .gap(5)
          .flex_wrap()
          .items_center()
          .child(div().text_size(10).text_color(t.dim).child("Repos 7d:"))
          .children(
            localTokens.topProjects.map((proj, i) =>
              div()
                .id(`roi-proj-${i}`)
                .px(6)
                .py(1)
                .rounded(4)
                .bg(t.background)
                .border(1)
                .border_color(t.border)
                .text_size(10)
                .text_color(t.muted)
                // Folder names are identifying: hidden identities show a numbered alias.
                .child(`${identitiesShown() ? proj.name : `Project ${i + 1}`} $${proj.costUsd.toFixed(2)}`),
            ),
          ),
      ),
    );
}

export function renderOverviewView(view, t, machinesList, snapshots) {
  const stop = (_e, cx) => cx.stop_propagation();
  const prefs = view.readPrefs();
  const multiMachine = machinesList.length > 1;
  const liveItems = view.allLiveItems(machinesList, snapshots);
  const historyMap = view.readHistory();
  const healthMap = view.readHealthMap();
  const incidents = view.readIncidentsMap();
  const backoffs = view.readBackoffs();
  const runningCounts = view.runningAgentsByProvider();
  const suggestion = prefs.switchHints ? findSwitchSuggestion(liveItems, prefs.alertThreshold, view.readSwitchDismissed()) : null;
  const agentsCard = renderAgentsCard(view, t);
  const sum = liveItems.length > 0 ? view.summarizeSnapshots(liveItems.map((x) => x.snap)) : null;

  const activeIncidents = view
    .visibleProviders()
    .map((p) => ({ provider: p, incident: incidents[p.id] }))
    .filter((x) => x.incident && x.incident.indicator && x.incident.indicator !== "none");

  const lowestVal = sum ? formatPercent(sum.minFrac) : "—";
  const lowestCol = sum ? healthColor(t, sum.minFrac) : t.dim;
  const resetVal = sum?.soonestReset
    ? formatDuration(sum.soonestReset - view.now)
    : liveItems.length > 0
      ? "None"
      : "—";
  const resetSub = sum?.soonestReset
    ? `At ${formatResetClock(sum.soonestReset, view.now)}`
    : liveItems.length > 0
      ? "All fresh"
      : "";

  const healthRows = machinesList
    .map((m, i) => ({ id: machineStorageKey(m), host: machineName(m), line: formatHealthLine(healthMap[machineStorageKey(m)]) }))
    .filter((x) => Boolean(x.line));
  const localTokens = view.aggregateLocalTokens(machinesList);
  const localLlmSavings = view.aggregateLocalLlmSavings(machinesList);
  const partialReasons = [...new Set([...(localTokens?.partialReasons || []), ...(localLlmSavings?.partialReasons || [])])];
  const activeRepoName = view.activeSpaceProjectName();
  const activeRepoMatch =
    localTokens && activeRepoName ? localTokens.byProject?.[activeRepoName.toLowerCase()] || null : null;
  const logsConsentCard = view.renderLocalLogsConsent(t);

  return v_flex()
    .gap(11)
    .when(Boolean(localTokens?.partial || localLlmSavings?.partial), (el) =>
      el.child(div().text_size(11).text_color(t.dim).child(partialReasons.length ? `Incomplete log totals (${partialReasons.join(", ")})` : "Log totals are incomplete.")),
    )
    .when(prefs.alertIncidents && activeIncidents.length > 0, (el) =>
      el.child(renderIncidentAlertBanner(t, activeIncidents)),
    )
    .when(Boolean(suggestion), (el) =>
      el.child(renderSwitchBanner(view, t, suggestion, multiMachine)),
    )
    .child(
      h_flex()
        .gap(8)
        .child(
          renderStatCard(
            t,
            "ov-active",
            "LIVE ACCOUNTS",
            String(liveItems.length),
            multiMachine ? `Across ${machinesList.length} hosts` : machineName(machinesList[0]),
            t.foreground,
          ),
        )
        .child(
          renderStatCard(
            t,
            "ov-lowest",
            "LOWEST QUOTA",
            lowestVal,
            sum ? `Best ${formatPercent(sum.maxFrac)}` : "Waiting for sync",
            lowestCol,
          ),
        )
        .child(
          renderStatCard(t, "ov-reset", "NEXT RESET", resetVal, resetSub, t.foreground),
        ),
    )
    .when(Boolean(agentsCard), (el) => el.child(agentsCard))
    .when(liveItems.length === 0, (el) =>
      el.child(
        v_flex()
          .p(16)
          .gap(6)
          .items_center()
          .rounded(10)
          .bg(t.surface)
          .border(1)
          .border_color(t.border)
          .child(
            div()
              .text_size(12.5)
              .font_medium()
              .text_color(t.foreground)
              .child("No active providers detected on this host yet"),
          )
          .child(
            div()
              .text_size(11)
              .text_color(t.dim)
              .child("Switch the header machine selector or click a provider tab to inspect errors."),
          ),
      ),
    )
    .child(
      v_flex()
        .gap(8)
        .children(
          liveItems.map(({ provider, entry, snap }) => {
            const frac = clampFraction(snap.lowestRemaining);
            const pctNum = Math.round(frac * 100);
            const barColor = healthColor(t, frac);
            const entryTitle = formatEntryTitle(entry, snap, multiMachine);
            const showSubTitle = entryTitle !== "Default";
            const acctTag = formatAccountTag(snap.account);
            const credTag = formatCreditsTag(provider.id, snap.credits);
            const leftMeta = [compactBucketLine(snap), credTag].filter(Boolean).join(" · ");
            const rightMeta = snap.nextResetMs
              ? `resets ${formatDuration(snap.nextResetMs - view.now)}`
              : "fresh";
            const pace = estimateBurnEta(historyMap[entry.key], frac, snap.nextResetMs, view.now);
            const launchBtn = renderLaunchButton(
              view,
              t,
              `ov-launch-${entry.key}`,
              provider,
              entry,
              "Launch",
            );
            // A low account keeps a one-click switch on its own card, even with the banner dismissed.
            const switchTo =
              prefs.switchHints && prefs.alertThreshold > 0 && frac <= prefs.alertThreshold
                ? switchAlternatives(liveItems, { provider, entry, snap }, 1)[0]
                : null;
            const switchBtn = switchTo
              ? renderLaunchButton(
                  view,
                  t,
                  `ov-switch-${entry.key}`,
                  switchTo.provider,
                  switchTo.entry,
                  `Switch to ${view.readPrefs().showEmails && switchTo.entry.label || switchTo.provider.shortName}`,
                )
              : null;
            const incBadge = renderIncidentBadge(t, incidents[provider.id]);
            const runBadge = renderRunningBadge(t, runningCounts[provider.id]);
            const backoffBadge = renderBackoffBadge(t, backoffs[entry.key], view.now);

            const card = v_flex()
              .id(`ov-card-${entry.key}`)
              .p(10)
              .gap(6)
              .rounded(9)
              .bg(t.surface)
              .border(1)
              .border_color(t.border)
              .hover((s) => s.border_color(t.accent))
              .cursor_pointer()
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => view.selectTab(provider.id, cx))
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
                      .child(div().size(7).rounded_full().flex_none().bg(barColor))
                      .child(
                        div()
                          .flex_none()
                          .text_size(12.5)
                          .font_semibold()
                          .text_color(t.foreground)
                          .child(provider.shortName),
                      )
                      .when(showSubTitle, (el) =>
                        el.child(
                          div()
                            .px(5)
                            .py(1)
                            .rounded(4)
                            .bg(t.raised)
                            .text_size(10)
                            .text_color(t.muted)
                            .truncate()
                            .child(entryTitle),
                        ),
                      )
                      .when(Boolean(runBadge), (el) => el.child(runBadge))
                      .when(Boolean(incBadge), (el) => el.child(incBadge))
                      .when(Boolean(backoffBadge), (el) => el.child(backoffBadge))
                      .when(Boolean(acctTag), (el) =>
                        el.child(div().text_size(10.5).text_color(t.dim).truncate().child(acctTag)),
                      ),
                  )
                  .child(
                    h_flex()
                      .gap(6)
                      .flex_none()
                      .items_center()
                      .child(
                        div()
                          .text_size(13)
                          .font_semibold()
                          .text_color(barColor)
                          .child(snap.summary),
                      )
                      .when(Boolean(switchBtn), (el) => el.child(switchBtn))
                      .when(Boolean(launchBtn), (el) => el.child(launchBtn)),
                  ),
              )
              .child(
                h_flex()
                  .w_full()
                  .h(5)
                  .rounded_full()
                  .bg(t.border)
                  .overflow_hidden()
                  .when(pctNum > 0, (el) =>
                    el.child(div().h_full().w(`${pctNum}%`).rounded_full().bg(barColor)),
                  ),
              )
              .child(
                h_flex()
                  .items_center()
                  .justify_between()
                  .gap(8)
                  .text_size(10.5)
                  .child(div().text_color(t.muted).truncate().child(leftMeta))
                  .child(div().flex_none().text_color(t.dim).child(rightMeta)),
              )
              .when(Boolean(pace), (el) =>
                el.child(
                  div()
                    .text_size(10)
                    .text_color(pace.willDepleteBeforeReset ? t.blocked : t.dim)
                    .child(pace.label),
                ),
              );
            return view.withProviderDrag(card, provider.id, t);
          }),
        ),
    )
    .when(Boolean(logsConsentCard), (el) => el.child(logsConsentCard))
    .when(Boolean(localTokens && localTokens.week.tokens > 0), (el) =>
      el.child(renderLocalTokensCard(view, t, localTokens, activeRepoMatch, prefs)),
    )
    .when(Boolean(localLlmSavings && localLlmSavings.week.tokens > 0), (el) =>
      el.child(renderLocalLlmSavingsCard(view, t, localLlmSavings, { idPrefix: "ov" })),
    )
    .when(healthRows.length > 0, (el) =>
      el.child(
        v_flex()
          .p(10)
          .gap(5)
          .rounded(8)
          .bg(t.surface)
          .border(1)
          .border_color(t.border)
          .child(div().text_size(10).font_medium().text_color(t.dim).child("HOST HEALTH"))
          .children(
            healthRows.map((hr) =>
              h_flex()
                .id(`ov-health-${hr.id}`)
                .items_center()
                .justify_between()
                .gap(8)
                .text_size(10.5)
                .child(div().font_medium().text_color(t.muted).child(hr.host))
                .child(div().text_color(t.dim).truncate().child(hr.line)),
            ),
          ),
      ),
    );
}
