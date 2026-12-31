// Individual provider detail view (both single-account and stacked multi-account).
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { formatEntryTitle } from "../providers/accounts.js";
import {
  clampFraction,
  formatPercent,
  formatDuration,
  formatResetClock,
  formatAccountSummary,
  formatCreditsTag,
  estimateBurnEta,
  findSwitchSuggestion,
  healthColor,
  machineName,
  manualRetryAllowed,
  redactText,
} from "../format.js";
import {
  renderStatCard,
  renderLaunchButton,
  renderIncidentBadge,
  renderRunningBadge,
  renderBackoffBadge,
  renderSwitchBanner,
  renderSparkline,
  renderBucket,
  renderGroupCard,
  renderLocalLlmSavingsCard,
} from "./components.js";
import { renderAgentsCard } from "./agents.js";

function renderAccountCard(
  view,
  t,
  provider,
  entry,
  snap,
  err,
  backoff,
  isLoad,
  multiMachine,
  historyMap,
) {
  const stop = (_e, cx) => cx.stop_propagation();
  const title = formatEntryTitle(entry, snap, multiMachine);
  const subParts = [];
  const acctSummary = formatAccountSummary(snap?.account);
  if (acctSummary) subParts.push(acctSummary);
  const creditsTag = formatCreditsTag(provider.id, snap?.credits);
  if (creditsTag) subParts.push(creditsTag);
  if (view.readPrefs().showEmails && entry.configDir) subParts.push(redactText(entry.configDir));
  const subLine = subParts.join(" · ");

  const frac = snap ? clampFraction(snap.lowestRemaining) : 0;
  const barColor = snap ? healthColor(t, frac) : isLoad ? t.accent : t.dim;
  const pace = snap
    ? estimateBurnEta(historyMap[entry.key], frac, snap.nextResetMs, view.now)
    : null;
  const launchBtn = renderLaunchButton(
    view,
    t,
    `launch-entry-${entry.key}`,
    provider,
    entry,
    "Launch",
  );
  const isBackedOff = Boolean(backoff && backoff.untilMs > view.now);
  const backoffBadge = renderBackoffBadge(t, backoff, view.now);

  return v_flex()
    .id(`account-card-${entry.key}`)
    .p(12)
    .gap(10)
    .rounded(10)
    .bg(t.surface)
    .border(1)
    .border_color(err && !snap && !isBackedOff ? t.blocked : isBackedOff ? t.working : t.border)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          h_flex()
            .flex_1()
            .min_w(0)
            .gap(8)
            .items_center()
            .child(div().size(8).rounded_full().flex_none().bg(barColor))
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(1)
                .child(
                  h_flex()
                    .gap(6)
                    .items_center()
                    .child(
                      div()
                        .text_size(13)
                        .font_semibold()
                        .text_color(t.foreground)
                        .truncate()
                        .child(title),
                    )
                    .when(Boolean(backoffBadge), (el) => el.child(backoffBadge)),
                )
                .when(Boolean(subLine), (el) =>
                  el.child(div().text_size(10.5).text_color(t.dim).truncate().child(subLine)),
                ),
            ),
        )
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(
              div()
                .text_size(15)
                .font_semibold()
                .text_color(snap ? barColor : t.dim)
                .child(snap ? snap.summary : isLoad ? "…" : "—"),
            )
            .when(Boolean(launchBtn && snap), (el) => el.child(launchBtn))
            .child(
              div()
                .id(`refresh-entry-${entry.key}`)
                .size(22)
                .flex()
                .items_center()
                .justify_center()
                .rounded(5)
                .border(1)
                .border_color(t.border)
                .bg(t.raised)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => view.refreshEntry(entry, cx, true))
                .child(
                  isLoad
                    ? svg("mods/ai-usage-monitor/icons/refresh.svg")
                        .size(11)
                        .text_color(t.accent)
                        .spin(900)
                    : svg("mods/ai-usage-monitor/icons/refresh.svg")
                        .size(11)
                        .text_color(t.muted),
                ),
            ),
        ),
    )
    .when(Boolean(err && !isBackedOff), (el) =>
      el.child(div().text_size(11).text_color(t.blocked).child(redactText(err))),
    )
    .when(!snap && isLoad, (el) =>
      el.child(
        div()
          .text_size(11.5)
          .text_color(t.muted)
          .child(`Fetching ${provider.shortName} on ${entry.machine ? machineName(entry.machine) : "this computer"}…`),
      ),
    )
    .when(Boolean(snap), (el) =>
      el
        .child(
          v_flex()
            .gap(10)
            .children(
              snap.groups.map((g) =>
                v_flex()
                  .id(`acct-grp-${entry.key}-${g.id}`)
                  .gap(8)
                  .when(snap.groups.length > 1, (el2) =>
                    el2.child(
                      div()
                        .text_size(11.5)
                        .font_semibold()
                        .text_color(t.muted)
                        .child(g.name),
                    ),
                  )
                  .children(
                    g.buckets.map((b) => renderBucket(t, `${entry.key}-${g.id}`, b, view.now)),
                  ),
              ),
            ),
        )
        .when(Boolean(pace), (el2) =>
          el2.child(
            div()
              .text_size(10.5)
              .text_color(pace.willDepleteBeforeReset ? t.blocked : t.dim)
              .child(pace.label),
          ),
        )
        .child(renderSparkline(t, entry.key, historyMap[entry.key], frac, view.now)),
    );
}

export function renderProviderView(view, t, provider, machinesList, entries, snapshots, errors) {
  const stop = (_e, cx) => cx.stop_propagation();
  const prefs = view.readPrefs();
  const multiMachine = machinesList.length > 1;
  const historyMap = view.readHistory();
  const incidents = view.readIncidentsMap();
  const backoffs = view.readBackoffs();
  const runningCounts = view.runningAgentsByProvider();
  const incident = incidents[provider.id] || null;
  const runCount = runningCounts[provider.id] || 0;
  const incBadge = renderIncidentBadge(t, incident);
  const runBadge = renderRunningBadge(t, runCount);
  const suggestion = prefs.switchHints
    ? findSwitchSuggestion(view.allLiveItems(machinesList, snapshots), prefs.alertThreshold, view.readSwitchDismissed())
    : null;
  const agentsCard = renderAgentsCard(view, t, { providerId: provider.id });
  const isLocalLlmProvider = provider.id === "ollama" || provider.id === "lmstudio";
  const localLlmCard = isLocalLlmProvider
    ? renderLocalLlmSavingsCard(
        view,
        t,
        view.aggregateLocalLlmSavings(machinesList, provider.id),
        {
          idPrefix: `prov-${provider.id}`,
          title:
            provider.id === "ollama"
              ? "OLLAMA TOKEN CONSUMPTION & CLOUD SAVINGS"
              : "LM STUDIO TOKEN CONSUMPTION & CLOUD SAVINGS",
          emptyHint:
            provider.id === "ollama"
              ? "No local Ollama token logs detected yet. Start Ollama with OLLAMA_DEBUG=1 (or route Claude Code / Codex / OpenCode through Ollama) to track tokens and cloud savings."
              : "No LM Studio token logs detected yet. Chat in LM Studio or enable server logs to track token consumption and cloud savings.",
        },
      )
    : null;

  const incidentStrip =
    incident && incident.indicator && incident.indicator !== "none"
      ? h_flex()
          .p(9)
          .gap(8)
          .items_center()
          .justify_between()
          .rounded(8)
          .bg(t.surface)
          .border(1)
          .border_color(
            incident.indicator === "major" || incident.indicator === "critical"
              ? t.blocked
              : t.working,
          )
          .child(
            div()
              .text_size(11)
              .text_color(t.foreground)
              .truncate()
              .child(`Status: ${incident.description || incident.indicator}`),
          )
          .when(Boolean(incBadge), (el) => el.child(incBadge))
      : null;

  if (entries.length > 1) {
    const liveEntries = entries.filter((e) => Boolean(snapshots[e.key]));
    const visibleEntries = entries.filter((e) => {
      if (snapshots[e.key] || view.loading[e.key]) return true;
      if (!e.isDefault) return true;
      return liveEntries.length === 0;
    });

    const liveSnaps = liveEntries.map((e) => snapshots[e.key]);
    const sum = liveSnaps.length > 0 ? view.summarizeSnapshots(liveSnaps) : null;
    const bestVal = sum ? formatPercent(sum.maxFrac) : "—";
    const bestColor = sum ? healthColor(t, sum.maxFrac) : t.dim;
    const resetVal = sum?.soonestReset
      ? formatDuration(sum.soonestReset - view.now)
      : liveSnaps.length > 0
        ? "None"
        : "—";
    const resetSub = sum?.soonestReset
      ? `At ${formatResetClock(sum.soonestReset, view.now)}`
      : liveSnaps.length > 0
        ? "All windows fresh"
        : "";

    return v_flex()
      .gap(12)
      .when(Boolean(incidentStrip), (el) => el.child(incidentStrip))
      .when(Boolean(suggestion && suggestion.low.provider.id === provider.id), (el) =>
        el.child(renderSwitchBanner(view, t, suggestion, multiMachine)),
      )
      .when(Boolean(agentsCard), (el) => el.child(agentsCard))
      .child(
        h_flex()
          .gap(8)
          .child(
            renderStatCard(
              t,
              "stat-accounts",
              "ACCOUNTS",
              `${liveSnaps.length}/${visibleEntries.length}`,
              multiMachine ? "Across machines" : "Configured profiles",
              t.foreground,
            ),
          )
          .child(
            renderStatCard(
              t,
              "stat-best",
              "BEST AVAILABLE",
              bestVal,
              sum && liveSnaps.length > 1 ? `Range ${sum.text}` : "Highest remaining",
              bestColor,
            ),
          )
          .child(renderStatCard(t, "stat-reset", "NEXT RESET", resetVal, resetSub, t.foreground)),
      )
      .child(
        v_flex()
          .gap(10)
          .children(
            visibleEntries.map((entry) =>
              renderAccountCard(
                view,
                t,
                provider,
                entry,
                snapshots[entry.key] || null,
                errors[entry.key] || null,
                backoffs[entry.key] || null,
                Boolean(view.loading[entry.key]),
                multiMachine,
                historyMap,
              ),
            ),
          ),
      )
      .when(Boolean(localLlmCard), (el) => el.child(localLlmCard));
  }

  if (!entries || entries.length === 0) {
    return v_flex()
      .gap(12)
      .when(Boolean(incidentStrip), (el) => el.child(incidentStrip))
      .when(Boolean(agentsCard), (el) => el.child(agentsCard))
      .child(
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
              .child(`All ${provider.shortName} profiles are disabled`),
          )
          .child(
            div()
              .text_size(11)
              .text_color(t.dim)
              .child("Re-enable a profile in Profiles settings to resume tracking this provider."),
          ),
      )
      .when(Boolean(localLlmCard), (el) => el.child(localLlmCard));
  }

  // Single-account view
  const entry = entries[0];
  const machine = entry.machine;
  const snapshot = snapshots[entry.key] || null;
  const isLoading = Boolean(view.loading[entry.key]);
  const error = errors[entry.key] || null;
  const backoff = backoffs[entry.key] || null;
  const isBackedOff = Boolean(backoff && backoff.untilMs > view.now);
  const backoffBadge = renderBackoffBadge(t, backoff, view.now);

  const lowest = snapshot ? formatPercent(snapshot.lowestRemaining) : "—";
  const lowestColor = snapshot ? healthColor(t, snapshot.lowestRemaining) : t.dim;
  const midLabel = snapshot?.credits?.label || "PLAN";
  const midVal =
    snapshot?.credits?.display ??
    (snapshot?.credits?.remaining != null ? String(snapshot.credits.remaining) : "—");
  const midSub = snapshot?.credits?.sub || provider.subtitle;
  const nextResetVal = snapshot?.nextResetMs
    ? formatDuration(snapshot.nextResetMs - view.now)
    : snapshot
      ? "None"
      : "—";
  const nextResetSub = snapshot?.nextResetMs
    ? `At ${formatResetClock(snapshot.nextResetMs, view.now)}`
    : snapshot
      ? "All windows fresh"
      : "";
  const accountText = formatAccountSummary(snapshot?.account);
  const launchBtn = renderLaunchButton(
    view,
    t,
    `launch-single-${entry.key}`,
    provider,
    entry,
    `Launch ${provider.shortName}`,
  );

  return v_flex()
    .gap(12)
    .when(Boolean(incidentStrip), (el) => el.child(incidentStrip))
    .when(Boolean(suggestion && suggestion.low.entry.key === entry.key), (el) =>
      el.child(renderSwitchBanner(view, t, suggestion, multiMachine)),
    )
    .when(Boolean(agentsCard), (el) => el.child(agentsCard))
    .when(Boolean(isBackedOff), (el) =>
      el.child(
        h_flex()
          .p(9)
          .gap(8)
          .items_center()
          .justify_between()
          .rounded(8)
          .bg(t.surface)
          .border(1)
          .border_color(t.working)
          .child(
            div()
              .text_size(11)
              .text_color(t.working)
              .truncate()
              .child(
                `Rate-limited (429) — showing cached reading; auto-retry in ${formatDuration(backoff.untilMs - view.now)}${manualRetryAllowed(backoff, view.now) ? " · Refresh to try now" : ""}`,
              ),
          ),
      ),
    )
    .when(Boolean(error && !isBackedOff), (el) =>
      el.child(
        h_flex()
          .p(10)
          .gap(10)
          .items_center()
          .justify_between()
          .rounded(8)
          .bg(t.surface)
          .border(1)
          .border_color(t.blocked)
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .gap(2)
              .child(
                div()
                  .text_size(11.5)
                  .font_semibold()
                  .text_color(t.blocked)
                  .child(`Could not refresh ${provider.name} on ${machine ? machineName(machine) : "this computer"}`),
              )
              .child(div().text_size(11).text_color(t.muted).child(redactText(error))),
          )
          .child(
            div()
              .id("retry-btn")
              .px(8)
              .py(4)
              .rounded(6)
              .bg(t.raised)
              .border(1)
              .border_color(t.border)
              .text_size(11)
              .text_color(t.foreground)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => view.refreshEntry(entry, cx, true))
              .child("Retry"),
          ),
      ),
    )
    .when(!snapshot && isLoading, (el) =>
      el.child(
        h_flex()
          .p(18)
          .gap(10)
          .items_center()
          .justify_center()
          .rounded(10)
          .bg(t.surface)
          .border(1)
          .border_color(t.border)
          .child(
            svg("mods/ai-usage-monitor/icons/refresh.svg")
              .size(15)
              .text_color(t.accent)
              .spin(900),
          )
          .child(
            div()
              .text_size(12.5)
              .text_color(t.muted)
              .child(`Fetching ${provider.name} usage on ${machine ? machineName(machine) : "this computer"}…`),
          ),
      ),
    )
    .when(Boolean(snapshot), (el) =>
      el
        .child(
          h_flex()
            .px(10)
            .py(6)
            .items_center()
            .justify_between()
            .gap(8)
            .rounded(7)
            .bg(t.surface)
            .border(1)
            .border_color(t.border)
            .text_size(11)
            .child(
              h_flex()
                .flex_1()
                .min_w(0)
                .gap(6)
                .items_center()
                .child(
                  div()
                    .text_color(t.muted)
                    .truncate()
                    .child(
                      [view.readPrefs().showEmails ? entry.label : entry.alias, accountText].filter(Boolean).join(" · ") ||
                        `${provider.name} · ${machineName(machine)}`,
                    ),
                )
                .when(Boolean(runBadge), (el2) => el2.child(runBadge))
                .when(Boolean(backoffBadge), (el2) => el2.child(backoffBadge)),
            )
            .when(Boolean(launchBtn), (el2) => el2.child(launchBtn)),
        )
        .child(
          h_flex()
            .gap(8)
            .child(
              renderStatCard(
                t,
                "stat-lowest",
                "LOWEST QUOTA",
                lowest,
                "Across active pools",
                lowestColor,
              ),
            )
            .child(
              renderStatCard(t, "stat-credits", midLabel, midVal, midSub, t.foreground),
            )
            .child(
              renderStatCard(t, "stat-reset", "NEXT RESET", nextResetVal, nextResetSub, t.foreground),
            ),
        )
        .child(
          v_flex()
            .gap(10)
            .children(snapshot.groups.map((g) => renderGroupCard(t, entry.key, g, view.now))),
        )
        .child(
          renderSparkline(t, entry.key, historyMap[entry.key], snapshot.lowestRemaining, view.now),
        )
        .when(Boolean(snapshot.note), (el2) =>
          el2.child(
            v_flex()
              .p(10)
              .gap(6)
              .rounded(8)
              .bg(t.surface)
              .border(1)
              .border_color(t.border)
              .child(
                h_flex()
                  .id("toggle-note")
                  .items_center()
                  .justify_between()
                  .cursor_pointer()
                  .on_mouse_down("left", stop)
                  .on_click((_e, cx) => {
                    view.showInfo = !view.showInfo;
                    cx.notify();
                  })
                  .child(
                    div()
                      .text_size(11.5)
                      .font_medium()
                      .text_color(t.muted)
                      .child(`How ${provider.name} quota works`),
                  )
                  .child(
                    div()
                      .text_size(11)
                      .text_color(t.dim)
                      .child(view.showInfo ? "Hide" : "Show"),
                  ),
              )
              .when(view.showInfo, (el3) =>
                el3.child(div().text_size(11).text_color(t.dim).child(redactText(snapshot.note))),
              ),
          ),
        ),
    )
    .when(Boolean(localLlmCard), (el) => el.child(localLlmCard));
}
