// In-panel Profiles Manager, Visible Providers, Bottom-Bar Style/Lane, Alerts & Budget ROI settings.
import { div } from "gpui-kit";
import { v_flex, h_flex, Input } from "gpui-base";
import { PROVIDERS, getProvider } from "../providers/index.js";
import { ACCOUNTS_FILENAME } from "../providers/accounts.js";
import { LOCAL_BASELINE_OPTIONS } from "../providers/localLlmSavings.js";
import { PRICE_SOURCES, priceSourceSummary } from "../providers/priceList.js";
import { describeWebhookTarget } from "../providers/webhook.js";
import { USAGE_LAYOUT } from "../layoutSetup.js";
import { machineName, redactText } from "../format.js";

export const ALERT_THRESHOLDS = [0, 0.1, 0.2, 0.3];
export const BAR_DENSITIES = ["minimal", "compact", "detailed"];
export const WINDOW_TITLE_MODES = ["off", "low", "always"];
const WINDOW_TITLE_MODE_LABELS = { off: "Off", low: "When low", always: "Always" };
export const BAR_WINDOWS = [
  { id: "min", label: "Lowest" },
  { id: "5h", label: "5h" },
  { id: "weekly", label: "7d" },
];
export const MONTHLY_BUDGET_PRESETS = [0, 20, 100, 200];
export const DAILY_SPEND_ALERT_PRESETS = [0, 10, 25, 50, 100];
export const SESSION_SPEND_ALERT_PRESETS = [0, 5, 10, 25, 50];

/** Providers by name, for the show/hide lists. */
function providersByName() {
  return [...PROVIDERS].sort((a, b) => a.shortName.localeCompare(b.shortName));
}

export function renderProviderPicker(view, t) {
  const stop = (_e, cx) => cx.stop_propagation();
  const visibleIds = new Set(view.visibleProviders().map((p) => p.id));
  const lockedByProfile = new Set(
    view
      .readCustomAccounts()
      .filter((a) => a.enabled !== false)
      .map((a) => a.provider),
  );

  return v_flex()
    .id("provider-picker-bar")
    .px(12)
    .py(8)
    .gap(6)
    .bg(t.chrome)
    .border_b(1)
    .border_color(t.border)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          div()
            .text_size(10.5)
            .font_medium()
            .text_color(t.muted)
            .child("Show / hide providers"),
        )
        .child(
          h_flex()
            .gap(5)
            .child(
              div()
                .id("provider-picker-detect")
                .px(7)
                .py(2)
                .rounded(5)
                .bg(t.raised)
                .border(1)
                .border_color(t.border)
                .text_size(10)
                .text_color(t.muted)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => {
                  view.showProviderPicker = false;
                  view.runDetection(cx, { manual: true });
                })
                .child("Detect installed"),
            )
            .child(
          div()
            .id("provider-picker-done")
            .px(7)
            .py(2)
            .rounded(5)
            .bg(t.raised)
            .border(1)
            .border_color(t.border)
            .text_size(10)
            .text_color(t.foreground)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .on_mouse_down("left", stop)
            .on_click((_e, cx) => {
              view.showProviderPicker = false;
              cx.notify();
            })
            .child("Done"),
            ),
        ),
    )
    .child(
      h_flex()
        .gap(5)
        .flex_wrap()
        .children(
          providersByName().map((p) => {
            const on = visibleIds.has(p.id);
            const hasProfile = lockedByProfile.has(p.id);
            return h_flex()
              .id(`pick-prov-${p.id}`)
              .h(24)
              .px(8)
              .gap(4)
              .items_center()
              .rounded(6)
              .border(1)
              .border_color(on ? t.accent : t.border)
              .bg(on ? t.selected : t.surface)
              .text_size(11)
              .text_color(on ? t.foreground : t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(on ? t.selected : t.hover).text_color(t.foreground))
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => view.toggleProviderVisibility(p.id, cx))
              .child(on ? "✓" : "+")
              .child(p.shortName)
              .when(hasProfile && on, (el) =>
                el.child(div().text_size(9.5).text_color(t.dim).child("(profile)")),
              );
          }),
        ),
    );
}

function settingsButton(id, label, t, { primary = false, disabled = false, onClick } = {}) {
  const stop = (_e, cx) => cx.stop_propagation();
  return div()
    .id(id)
    .px(9)
    .h(24)
    .flex()
    .items_center()
    .rounded(6)
    .border(1)
    .border_color(primary ? t.accent : t.border)
    .bg(primary ? t.solid : t.background)
    .text_size(11)
    .text_color(disabled ? t.dim : primary ? t.solid_foreground : t.foreground)
    .when(!disabled, (el) =>
      el
        .cursor_pointer()
        .hover((s) => s.bg(primary ? t.accent : t.hover))
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => onClick(cx)),
    )
    .child(label);
}

/** A labelled row of mutually exclusive choices. */
function choiceRow(t, label, idPrefix, options, current, onPick, hint = null) {
  const stop = (_e, cx) => cx.stop_propagation();
  return v_flex()
    .gap(4)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .child(div().text_size(11.5).text_color(t.muted).child(label))
        .child(
          h_flex()
            .gap(5)
            .children(
              options.map((o) => {
                const active = current === o.id;
                return div()
                  .id(`${idPrefix}-${o.id}`)
                  .px(8)
                  .h(24)
                  .flex()
                  .items_center()
                  .rounded(6)
                  .border(1)
                  .border_color(active ? t.accent : t.border)
                  .bg(active ? t.selected : t.background)
                  .text_size(11)
                  .text_color(active ? t.foreground : t.muted)
                  .cursor_pointer()
                  .hover((s) => s.bg(active ? t.selected : t.hover))
                  .on_mouse_down("left", stop)
                  .on_click((_e, cx) => onPick(o.id, cx))
                  .child(o.label);
              }),
            ),
        ),
    )
    .when(Boolean(hint), (el) => el.child(div().text_size(10).text_color(t.dim).child(hint)));
}

/** Alerts & notifications: what to be told about, and how. Every alert can be turned off. */
export function renderAlertsCard(view, t) {
  const prefs = view.readPrefs();
  const onOff = [
    { id: "off", label: "Off" },
    { id: "on", label: "On" },
  ];
  const toggle = (label, idPrefix, key, hint = null, after = null) =>
    choiceRow(
      t,
      label,
      idPrefix,
      onOff,
      prefs[key] ? "on" : "off",
      (id, cx) => {
        view.updatePrefs({ [key]: id === "on" });
        if (after) after();
        cx.notify();
      },
      hint,
    );
  const heading = (text) => div().pt(2).text_size(10.5).font_medium().text_color(t.dim).child(text);
  const webhookTarget = describeWebhookTarget(view.readWebhookConfig());
  return v_flex()
    .id("alerts-card")
    .p(12)
    .gap(10)
    .rounded(10)
    .bg(t.surface)
    .border(1)
    .border_color(t.border)
    .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child("Alerts & notifications"))
    .child(heading("WHAT TO TELL YOU ABOUT"))
    .child(
      choiceRow(
        t,
        "Running low below",
        "thresh",
        ALERT_THRESHOLDS.map((val) => ({ id: String(val), label: val === 0 ? "Off" : `${Math.round(val * 100)}%` })),
        String(prefs.alertThreshold),
        (id, cx) => {
          view.updatePrefs({ alertThreshold: Number(id) });
          view.syncWindowTitle();
          cx.notify();
        },
        "The level that counts as low for alerts and switch suggestions.",
      ),
    )
    .child(toggle("Low quota", "alert-low", "alertLowQuota"))
    .child(toggle("Quota reset", "alert-reset", "alertReset", "When a provider you ran low on has quota again."))
    .child(toggle("Provider outages", "alert-incidents", "alertIncidents", "Major incidents on a provider's status page: alerts and the overview banner."))
    .child(toggle("Switch suggestions", "switch-hints", "switchHints", "Suggests another provider with quota left when one runs low."))
    .child(
      choiceRow(
        t,
        "Daily spend alert",
        "spend-daily",
        DAILY_SPEND_ALERT_PRESETS.map((val) => ({ id: String(val), label: val === 0 ? "Off" : `$${val}` })),
        String(prefs.dailySpendAlertUsd),
        (id, cx) => {
          view.updatePrefs({ dailySpendAlertUsd: Number(id) });
          cx.notify();
        },
        "Alerts once per day when API-equivalent spend from local logs crosses this cap.",
      ),
    )
    .child(
      choiceRow(
        t,
        "Single-tab spend alert",
        "spend-session",
        SESSION_SPEND_ALERT_PRESETS.map((val) => ({ id: String(val), label: val === 0 ? "Off" : `$${val}` })),
        String(prefs.sessionSpendAlertUsd),
        (id, cx) => {
          view.updatePrefs({ sessionSpendAlertUsd: Number(id) });
          cx.notify();
        },
        "Catches runaway agent loops when one tab's session spend crosses this cap.",
      ),
    )
    .child(heading("HOW"))
    .child(toggle("Herdr toasts", "toggle-alert-toast", "alertToast"))
    .child(toggle("System notifications", "toggle-alert-system", "alertSystem", "macOS Notification Center or Linux notify-send, on this computer."))
    .child(toggle("Sound", "toggle-alert-sound", "alertSound"))
    .child(
      choiceRow(
        t,
        "Window title quota",
        "title-mode",
        WINDOW_TITLE_MODES.map((mode) => ({ id: mode, label: WINDOW_TITLE_MODE_LABELS[mode] })),
        prefs.windowTitleMode,
        (id, cx) => {
          view.updatePrefs({ windowTitleMode: id });
          view.syncWindowTitle();
          cx.notify();
        },
        "Shows the tightest quota in the Herdr window title for Mission Control and app switchers.",
      ),
    )
    .child(
      toggle(
        "Webhook alerts",
        "toggle-alert-webhook",
        "alertWebhook",
        webhookTarget
          ? `Configured: ${webhookTarget}. HTTPS-only, public hosts only unless allowPrivateNetwork is set; alerts carry no profile names while identities are hidden.`
          : `Opt-in: add "webhook": {"url": {"file": "~/path/to/url"}} (or fromEnv/keychain; a plain "https://..." URL also works) in ${ACCOUNTS_FILENAME}.`,
      ),
    )
    .when(Boolean(webhookTarget || view.webhookStatusMsg), (el) =>
      el.child(
        h_flex()
          .items_center()
          .justify_between()
          .gap(8)
          .child(
            div()
              .text_size(10)
              .text_color(t.dim)
              .truncate()
              .child(redactText(view.webhookStatusMsg || `Target: ${webhookTarget}`)),
          )
          .when(Boolean(webhookTarget), (el2) =>
            el2.child(
              settingsButton("webhook-test", "Test webhook", t, {
                onClick: (cx) => view.testWebhook(cx),
              }),
            ),
          ),
      ),
    );
}

/** Privacy: what the mod shows, reads and exports, and clearing what it keeps. */
export function renderPrivacyCard(view, t) {
  const prefs = view.readPrefs();
  const onOff = [
    { id: "off", label: "Off" },
    { id: "on", label: "On" },
  ];
  return v_flex()
    .id("privacy-card")
    .p(12)
    .gap(10)
    .rounded(10)
    .bg(t.surface)
    .border(1)
    .border_color(t.border)
    .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child("Privacy"))
    .child(
      choiceRow(
        t,
        "Show names, emails & addresses",
        "privacy-emails",
        onOff,
        prefs.showEmails ? "on" : "off",
        (id, cx) => view.setShowIdentities(id === "on", cx),
        "Off: accounts show their profile label or plan, never your email, name or login; other machines show as Remote 1, 2…; no IP addresses.",
      ),
    )
    .child(
      choiceRow(
        t,
        "Token stats from agent logs",
        "privacy-logs",
        [
          { id: "off", label: "Off" },
          { id: "local", label: "This computer" },
        ],
        prefs.localLogs,
        (id, cx) => view.setLocalLogs(id, cx),
        "Reads conversation logs to count tokens; only counts, model and project folder names are kept.",
      ),
    )
    .children([...new Set([...view.availableMachines(), ...prefs.remoteLogMachines])].map((machine) =>
      choiceRow(
        t,
        `Agent logs on ${machineName(machine)}`,
        `privacy-logs-${machine}`,
        onOff,
        prefs.remoteLogMachines.includes(machine) ? "on" : "off",
        (id, cx) => view.setRemoteLogs(machine, id === "on", cx),
      ),
    ))
    .child(
      choiceRow(
        t,
        "Inspect agent screens for usage limits",
        "privacy-agent-screens",
        onOff,
        prefs.inspectAgentScreens ? "on" : "off",
        (id, cx) => view.setAgentScreenInspection(id === "on", cx),
        "Checks stopped agent terminals, including remote tabs, for limit notices. Resume is enabled per tab.",
      ),
    )
    .child(
      choiceRow(
        t,
        "Reports and copied summaries include real names",
        "privacy-export",
        onOff,
        prefs.exportDetails ? "on" : "off",
        (id, cx) => {
          view.updatePrefs({ exportDetails: id === "on" });
          cx.notify();
        },
        "Off: machine, profile and project names become machine-1, profile-1, project-1.",
      ),
    )
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          div()
            .text_size(10)
            .text_color(t.dim)
            .child(view.privacyMsg || "Usage readings, 24h history, token stats and alert records."),
        )
        .child(settingsButton("privacy-clear", "Clear cached data", t, { onClick: (cx) => view.clearCachedData(cx) })),
    );
}

/** Bottom bar & side panel: set up main-usage from inside Herdr (no install.sh needed). */
export function renderLayoutSetupCard(view, t) {
  const st = view.usageLayoutStatus();
  const busy = view.layoutSetupBusy;
  const shownIsUsage = st.current === USAGE_LAYOUT;

  let summary;
  if (st.bar && st.panel) {
    summary = `Active in "${st.current}". Cmd/Ctrl+Shift+U toggles the side panel.`;
  } else if (st.exists) {
    summary = `The "${USAGE_LAYOUT}" layout has them; you're on "${st.current}".`;
  } else {
    summary = `Not set up. Copies "${st.current}" (or Herdr's main) to "${USAGE_LAYOUT}" with a bottom usage bar and a side panel that stays across tabs. Your layout is left as it is.`;
  }

  const buttons = [];
  if (!st.exists && !(st.bar && st.panel)) {
    buttons.push(
      settingsButton("layout-setup", busy ? "Setting up…" : "Set up bar & side panel", t, {
        primary: true,
        disabled: busy,
        onClick: (cx) => view.setupUsageLayout(cx),
      }),
    );
  } else if (st.exists && !shownIsUsage) {
    buttons.push(
      settingsButton("layout-use", `Use ${USAGE_LAYOUT}`, t, {
        primary: true,
        disabled: busy,
        onClick: (cx) => view.setupUsageLayout(cx),
      }),
      settingsButton("layout-remove", `Delete ${USAGE_LAYOUT}`, t, {
        disabled: busy,
        onClick: (cx) => view.removeUsageLayout(cx),
      }),
    );
  } else if (shownIsUsage) {
    if (!(st.bar && st.panel)) {
      buttons.push(
        settingsButton("layout-repair", "Add missing bar / panel", t, {
          primary: true,
          disabled: busy,
          onClick: (cx) => view.setupUsageLayout(cx),
        }),
      );
    }
    const back = view.previousLayoutName();
    buttons.push(
      settingsButton("layout-back", `Switch back to ${back}`, t, {
        disabled: busy,
        onClick: () => view.switchToLayout(back),
      }),
    );
  }

  return v_flex()
    .p(12)
    .gap(8)
    .rounded(10)
    .bg(t.surface)
    .border(1)
    .border_color(t.border)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .child(
          div().text_size(12.5).font_semibold().text_color(t.foreground).child("Bottom Bar & Side Panel"),
        )
        .child(
          div()
            .text_size(10)
            .text_color(st.bar && st.panel ? t.done : t.dim)
            .child(st.bar && st.panel ? "● On" : st.exists ? "○ Other layout" : "○ Off"),
        ),
    )
    .child(div().text_size(11).text_color(t.muted).child(summary))
    .when(buttons.length > 0, (el) => el.child(h_flex().gap(6).flex_wrap().children(buttons)))
    .when(!!view.layoutSetupMsg, (el) =>
      el.child(div().text_size(10.5).text_color(t.dim).child(redactText(view.layoutSetupMsg))),
    )
    .when(!!view.layoutSetupError, (el) =>
      el.child(div().text_size(10.5).text_color(t.blocked).child(redactText(view.layoutSetupError))),
    )
    .when(shownIsUsage && st.exists, (el) =>
      el.child(
        div()
          .text_size(10)
          .text_color(t.dim)
          .child(`To delete "${USAGE_LAYOUT}", switch back first, then open this view from the floating window (Cmd/Ctrl+Shift+U).`),
      ),
    );
}

const SETTINGS_TABS = [
  { id: "general", label: "General" },
  { id: "alerts", label: "Alerts & Privacy" },
  { id: "profiles", label: "Profiles" },
];

export function renderSettingsView(view, t) {
  const stop = (_e, cx) => cx.stop_propagation();
  const prefs = view.readPrefs();
  const visibleIds = new Set(view.visibleProviders().map((p) => p.id));
  const { allAccounts, error: configError } = view.readCustomAccountsState();
  const machineOptions = ["local", ...view.availableMachines(), "*"];
  const activeTab = SETTINGS_TABS.some((x) => x.id === view.settingsTab) ? view.settingsTab : "general";

  const tabBar = h_flex()
    .id("settings-tab-bar")
    .p(3)
    .gap(4)
    .rounded(9)
    .bg(t.surface)
    .border(1)
    .border_color(t.border)
    .children(
      SETTINGS_TABS.map((tab) => {
        const active = activeTab === tab.id;
        const countSuffix = tab.id === "profiles" && allAccounts.length > 0 ? ` (${allAccounts.length})` : "";
        return div()
          .id(`settings-tab-${tab.id}`)
          .flex_1()
          .h(26)
          .flex()
          .items_center()
          .justify_center()
          .rounded(6)
          .bg(active ? t.selected : t.surface)
          .border(1)
          .border_color(active ? t.accent : t.surface)
          .text_size(11.5)
          .font_medium()
          .text_color(active ? t.foreground : t.muted)
          .cursor_pointer()
          .hover((s) => s.bg(active ? t.selected : t.hover).text_color(t.foreground))
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => {
            view.settingsTab = tab.id;
            cx.notify();
          })
          .child(`${tab.label}${countSuffix}`);
      }),
    );

  const visibleProvidersCard = v_flex()
    .p(12)
    .gap(8)
    .rounded(10)
    .bg(t.surface)
    .border(1)
    .border_color(t.border)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .child(
          div()
            .text_size(12.5)
            .font_semibold()
            .text_color(t.foreground)
            .child("Visible Providers"),
        )
        .child(
          h_flex()
            .gap(8)
            .items_center()
            .child(div().text_size(10).text_color(t.dim).child("Also via + in tab bar · drag tabs to reorder"))
            .child(
              settingsButton("settings-reset-order", "Reset order", t, {
                disabled: view.readPrefs().providerOrder.length === 0,
                onClick: (cx) => view.resetProviderOrder(cx),
              }),
            ),
        ),
    )
    .child(
      h_flex()
        .gap(5)
        .flex_wrap()
        .children(
          providersByName().map((p) => {
            const on = visibleIds.has(p.id);
            return h_flex()
              .id(`settings-prov-${p.id}`)
              .h(24)
              .px(8)
              .gap(4)
              .items_center()
              .rounded(6)
              .border(1)
              .border_color(on ? t.accent : t.border)
              .bg(on ? t.selected : t.background)
              .text_size(11)
              .text_color(on ? t.foreground : t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(on ? t.selected : t.hover).text_color(t.foreground))
              .on_mouse_down("left", stop)
              .on_click((_e, cx) => view.toggleProviderVisibility(p.id, cx))
              .child(on ? "✓" : "+")
              .child(p.shortName);
          }),
        ),
    );

  const barAndRoiCard = v_flex()
        .p(12)
        .gap(10)
        .rounded(10)
        .bg(t.surface)
        .border(1)
        .border_color(t.border)
        .child(
          div()
            .text_size(12.5)
            .font_semibold()
            .text_color(t.foreground)
            .child("Bar, Alerts & ROI"),
        )
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(8)
            .child(div().text_size(11.5).text_color(t.muted).child("Bottom bar style"))
            .child(
              h_flex()
                .gap(5)
                .children(
                  BAR_DENSITIES.map((mode) => {
                    const active = prefs.barDensity === mode;
                    const label = mode.charAt(0).toUpperCase() + mode.slice(1);
                    return div()
                      .id(`bar-density-${mode}`)
                      .px(8)
                      .h(24)
                      .flex()
                      .items_center()
                      .rounded(6)
                      .border(1)
                      .border_color(active ? t.accent : t.border)
                      .bg(active ? t.selected : t.background)
                      .text_size(11)
                      .text_color(active ? t.foreground : t.muted)
                      .cursor_pointer()
                      .hover((s) => s.bg(active ? t.selected : t.hover))
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => {
                        view.updatePrefs({ barDensity: mode });
                        view.syncBarLayout();
                        cx.notify();
                      })
                      .child(label);
                  }),
                ),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(8)
            .child(div().text_size(11.5).text_color(t.muted).child("Bottom bar window"))
            .child(
              h_flex()
                .gap(5)
                .children(
                  BAR_WINDOWS.map((w) => {
                    const active = prefs.barWindow === w.id;
                    return div()
                      .id(`bar-win-${w.id}`)
                      .px(8)
                      .h(24)
                      .flex()
                      .items_center()
                      .rounded(6)
                      .border(1)
                      .border_color(active ? t.accent : t.border)
                      .bg(active ? t.selected : t.background)
                      .text_size(11)
                      .text_color(active ? t.foreground : t.muted)
                      .cursor_pointer()
                      .hover((s) => s.bg(active ? t.selected : t.hover))
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => {
                        view.updatePrefs({ barWindow: w.id });
                        view.syncBarLayout();
                        cx.notify();
                      })
                      .child(w.label);
                  }),
                ),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(8)
            .child(div().text_size(11.5).text_color(t.muted).child("Monthly plan / ROI target"))
            .child(
              h_flex()
                .gap(5)
                .children(
                  MONTHLY_BUDGET_PRESETS.map((val) => {
                    const active = prefs.monthlyBudgetUsd === val;
                    return div()
                      .id(`budget-${val}`)
                      .px(8)
                      .h(24)
                      .flex()
                      .items_center()
                      .rounded(6)
                      .border(1)
                      .border_color(active ? t.accent : t.border)
                      .bg(active ? t.selected : t.background)
                      .text_size(11)
                      .text_color(active ? t.foreground : t.muted)
                      .cursor_pointer()
                      .hover((s) => s.bg(active ? t.selected : t.hover))
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => {
                        view.updatePrefs({ monthlyBudgetUsd: val });
                        cx.notify();
                      })
                      .child(val === 0 ? "Off" : `$${val}`);
                  }),
                ),
            ),
        )
        .child(
          v_flex()
            .gap(3)
            .child(
              h_flex()
                .items_center()
                .justify_between()
                .gap(8)
                .child(div().text_size(11.5).text_color(t.muted).child("Local LLM comparison"))
                .child(
                  h_flex()
                    .gap(4)
                    .children(
                      LOCAL_BASELINE_OPTIONS.map((opt) => {
                        const active = (prefs.localLlmBaseline || "auto") === opt.id;
                        return div()
                          .id(`llm-base-${opt.id}`)
                          .px(7)
                          .h(24)
                          .flex()
                          .items_center()
                          .rounded(6)
                          .border(1)
                          .border_color(active ? t.accent : t.border)
                          .bg(active ? t.selected : t.background)
                          .text_size(10.5)
                          .text_color(active ? t.foreground : t.muted)
                          .cursor_pointer()
                          .hover((s) => s.bg(active ? t.selected : t.hover))
                          .on_mouse_down("left", stop)
                          .on_click((_e, cx) => {
                            view.updatePrefs({ localLlmBaseline: opt.id });
                            cx.notify();
                          })
                          .child(opt.label);
                      }),
                    ),
                ),
            )
            .when(
              (prefs.localLlmBaseline || "auto") === "openrouter" && prefs.priceSource !== "live",
              (row) =>
                row.child(
                  div()
                    .text_size(10)
                    .text_color(t.dim)
                    .child("OpenRouter pricing needs the live models.dev price list (Settings → API prices → Live)."),
                ),
            ),
        )
        .child(
          choiceRow(
            t,
            "Focused tab context pill",
            "bar-agent-pill",
            [
              { id: "off", label: "Off" },
              { id: "on", label: "On" },
            ],
            prefs.barAgentPill ? "on" : "off",
            (id, cx) => {
              view.updatePrefs({ barAgentPill: id === "on" });
              view.syncBarLayout();
              cx.notify();
            },
            "Shows the active agent tab's context fill % and warm prompt cache timer in the bottom bar.",
          ),
        )
        .child(
          choiceRow(
            t,
            "API prices",
            "price-src",
            PRICE_SOURCES,
            prefs.priceSource,
            (id, cx) => view.setPriceSource(id, cx),
            (() => {
              const base = priceSourceSummary(prefs.priceSource, view.readPriceCache());
              const customCount = Object.keys(view.readCustomPrices()).length;
              return customCount > 0
                ? `${base} + ${customCount} custom override${customCount === 1 ? "" : "s"} in ${ACCOUNTS_FILENAME}.`
                : `${base} Custom overrides can be added under "prices" in ${ACCOUNTS_FILENAME}.`;
            })(),
          ),
        );

  const addProfileCard = v_flex()
        .p(12)
        .gap(10)
        .rounded(10)
        .bg(t.surface)
        .border(1)
        .border_color(t.border)
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .child(
              div()
                .text_size(12.5)
                .font_semibold()
                .text_color(t.foreground)
                .child("Add Account Profile"),
            )
            .child(div().text_size(10).text_color(t.dim).child(ACCOUNTS_FILENAME)),
        )
        .child(
          h_flex()
            .gap(5)
            .flex_wrap()
            .children(
              PROVIDERS.map((p) => {
                const sel = view.draftProvider === p.id;
                return div()
                  .id(`draft-prov-${p.id}`)
                  .px(7)
                  .h(24)
                  .flex()
                  .items_center()
                  .rounded(6)
                  .border(1)
                  .border_color(sel ? t.accent : t.border)
                  .bg(sel ? t.selected : t.background)
                  .text_size(11)
                  .text_color(sel ? t.foreground : t.muted)
                  .cursor_pointer()
                  .hover((s) => s.bg(sel ? t.selected : t.hover))
                  .on_mouse_down("left", stop)
                  .on_click((_e, cx) => {
                    view.draftProvider = p.id;
                    cx.notify();
                  })
                  .child(p.shortName);
              }),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(8)
            .child(div().text_size(11).text_color(t.muted).child("Target machine"))
            .child(
              h_flex()
                .gap(5)
                .flex_wrap()
                .children(
                  machineOptions.map((m) => {
                    const sel = view.draftMachine === m;
                    return div()
                      .id(`draft-mach-${m}`)
                      .px(7)
                      .h(22)
                      .flex()
                      .items_center()
                      .rounded(5)
                      .border(1)
                      .border_color(sel ? t.accent : t.border)
                      .bg(sel ? t.selected : t.background)
                      .text_size(10.5)
                      .text_color(sel ? t.foreground : t.muted)
                      .cursor_pointer()
                      .hover((s) => s.bg(sel ? t.selected : t.hover))
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => {
                        view.draftMachine = m;
                        cx.notify();
                      })
                      .child(m === "*" ? "all hosts" : machineName(m));
                  }),
                ),
            ),
        )
        .child(
          Input.new(view.profileLabelInput)
            .w_full()
            .h(30)
            .px(8)
            .rounded(6)
            .bg(t.input)
            .border(1)
            .border_color(t.border)
            .text_size(12)
            .text_color(t.foreground),
        )
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(
              Input.new(view.profileDirInput)
                .flex_1()
                .min_w(0)
                .h(30)
                .px(8)
                .rounded(6)
                .bg(t.input)
                .border(1)
                .border_color(t.border)
                .text_size(12)
                .text_color(t.foreground),
            )
            .child(
              div()
                .id("browse-profile-dir")
                .px(9)
                .h(30)
                .flex()
                .items_center()
                .rounded(6)
                .border(1)
                .border_color(t.border)
                .bg(t.raised)
                .text_size(11)
                .text_color(t.foreground)
                .cursor_pointer()
                .hover((s) => s.bg(t.hover))
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => view.pickProfileFolder(cx))
                .child("Browse…"),
            ),
        )
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(8)
            .child(
              div()
                .text_size(10.5)
                .text_color(view.profileErrorMsg ? t.blocked : t.done)
                .truncate()
                .child(redactText(view.profileErrorMsg || view.profileStatusMsg || "")),
            )
            .child(
              div()
                .id("save-profile-btn")
                .px(12)
                .h(28)
                .flex()
                .items_center()
                .rounded(6)
                .bg(t.solid)
                .text_size(11.5)
                .font_semibold()
                .text_color(t.solid_foreground)
                .cursor_pointer()
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => view.addDraftProfile(cx))
                .child(view.savingProfile ? "Saving…" : "Save Profile"),
            ),
        );

  const configuredProfilesCard = v_flex()
        .p(12)
        .gap(8)
        .rounded(10)
        .bg(t.surface)
        .border(1)
        .border_color(configError ? t.blocked : t.border)
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .child(
              div()
                .text_size(12.5)
                .font_semibold()
                .text_color(t.foreground)
                .child(`Configured Profiles (${allAccounts.length})`),
            )
            .child(div().text_size(10).text_color(t.dim).child("~/.config/herdr-app")),
        )
        .when(Boolean(configError), (el) =>
          el.child(div().text_size(11).text_color(t.blocked).child(configError)),
        )
        .children(
          (allAccounts || [])
            .filter((a) => (a.envRefused || []).length > 0)
            .map((a, idx) =>
              div()
                .id(`env-refused-${idx}-${a.provider}-${a.id}`)
                .text_size(11)
                .text_color(t.blocked)
                .child(
                  `${getProvider(a.provider).shortName} · ${prefs.showEmails ? a.label || a.id : "Profile"}: ${a.envRefused.join(", ")} ` +
                    `is unsupported or requires a credential reference in ${ACCOUNTS_FILENAME}. Move credentials before saving profiles. Use ` +
                    `{"file": "~/path/to/key"} (or {"fromEnv": "VAR"} / {"keychain": "service"}). Unsupported values are removed when profiles are saved.`,
                ),
            ),
        )
        .when(allAccounts.length === 0, (el) =>
          el.child(
            div()
              .text_size(11)
              .text_color(t.dim)
              .child("No extra profiles saved yet. Default machine logins are tracked automatically."),
          ),
        )
        .children(
          allAccounts.map((acc, idx) => {
            const prov = getProvider(acc.provider);
            const enabled = acc.enabled !== false;
            return h_flex()
              .id(`cfg-prof-${idx}-${acc.id}`)
              .p(8)
              .gap(8)
              .items_center()
              .justify_between()
              .rounded(7)
              .bg(t.background)
              .border(1)
              .border_color(t.border)
              .child(
                v_flex()
                  .flex_1()
                  .min_w(0)
                  .gap(2)
                  .child(
                    h_flex()
                      .gap(6)
                      .items_center()
                      .child(
                        div()
                          .text_size(11.5)
                          .font_semibold()
                          .text_color(enabled ? t.foreground : t.dim)
                          .child(`${prov.shortName} · ${prefs.showEmails ? acc.label || acc.id : "Profile"}`),
                      )
                      .child(
                        div()
                          .text_size(10)
                          .text_color(t.dim)
                          .child(acc.machine === "*" ? "all hosts" : machineName(acc.machine)),
                      ),
                  )
                  .when(prefs.showEmails && Boolean(acc.configDir), (el) =>
                    el.child(
                      div().text_size(10).text_color(t.dim).truncate().child(redactText(acc.configDir)),
                    ),
                  ),
              )
              .child(
                h_flex()
                  .gap(5)
                  .flex_none()
                  .items_center()
                  .child(
                    div()
                      .id(`toggle-prof-${idx}`)
                      .px(7)
                      .h(22)
                      .flex()
                      .items_center()
                      .rounded(5)
                      .border(1)
                      .border_color(enabled ? t.accent : t.border)
                      .bg(enabled ? t.selected : t.surface)
                      .text_size(10)
                      .text_color(enabled ? t.foreground : t.dim)
                      .cursor_pointer()
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => view.toggleProfileEnabled(cx, acc))
                      .child(enabled ? "On" : "Off"),
                  )
                  .child(
                    div()
                      .id(`del-prof-${idx}`)
                      .size(22)
                      .flex()
                      .items_center()
                      .justify_center()
                      .rounded(5)
                      .border(1)
                      .border_color(t.border)
                      .bg(t.raised)
                      .text_size(11)
                      .text_color(t.dim)
                      .cursor_pointer()
                      .hover((s) => s.bg(t.hover).text_color(t.blocked))
                      .on_mouse_down("left", stop)
                      .on_click((_e, cx) => view.deleteProfileAt(cx, acc))
                      .child("×"),
                  ),
              );
          }),
        );

  const root = v_flex().gap(12).child(tabBar);
  if (activeTab === "alerts") {
    return root.child(renderAlertsCard(view, t)).child(renderPrivacyCard(view, t));
  }
  if (activeTab === "profiles") {
    return root.child(addProfileCard).child(configuredProfilesCard);
  }
  return root
    .child(renderLayoutSetupCard(view, t))
    .child(visibleProvidersCard)
    .child(barAndRoiCard);
}
