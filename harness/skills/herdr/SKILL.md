---
name: herdr
description: >
  Control Herdr App and Herdr Core sessions and check Herdr AI provider quotas. Use only when the
  user mentions Herdr, checks provider quota before launching an agent, or asks to inspect or
  control spaces, workspaces, tabs, panes, commands, or another agent. Control commands require
  non-empty HC_TERMINAL_ID.
metadata:
  category: ops
---

# Herdr

## Overview

Herdr ships its operating instructions with the installed CLIs (`hc` for Herdr Core terminals and
agents; `herdr-app` for Herdr App layout and focus). Load the bundled skill from the installed
binary before issuing control commands.

For scriptable pre-launch quota checks, Herdr App's `ai-usage-monitor` mod persists normalized
provider snapshots in `"${HERDR_APP_HOME:-$HOME/.config/herdr-app}/shared.json"` under
`ai-usage-monitor.snapshots.v4`, where fractions represent remaining quota (`0..1`).

## Usage

Use this skill when the user explicitly asks to inspect or control a Herdr terminal, pane, tab,
space, workspace, or another agent, or when an agent launcher checks Herdr provider quota before
starting or restarting an agent.

## Steps

### Session and window control

1. Verify that `HC_TERMINAL_ID` is non-empty before running any control command.
2. If `HC_TERMINAL_ID` is empty (outside Herdr Core / Herdr App, including a legacy `HERDR_ENV=1`
   TUI shell), report that the session is outside Herdr Core / Herdr App and stop without issuing
   control commands.
3. Run `hc --skill` and read its output for terminal and agent operations (listing, reading,
   messaging, waiting, starting, or stopping). If the command fails or prints no instructions, report
   the failure and stop.
4. Run `herdr-app --skill` only when the request inspects or changes window layout, spaces, tabs,
   panes, or focus. Never launch bare `herdr-app` to inspect state.
5. Follow the selected bundled instructions for only the requested operation. When a terminal in
   `hc` reports no OSC 7501 status, treat it as live and accessible without inferring completion.

### Scriptable quota check

Run this read-only `jq` query before launching or relaunching an agent. It reads the local default
profile snapshot persisted by `ai-usage-monitor` (no `HC_TERMINAL_ID` required) and converts
`lowestRemaining` (`0..1`) into `usedPercent` (`0..100`):

- `PROVIDER=codex` — Codex (enabled by default).
- `PROVIDER=antigravity` — agy / Gemini quota pool (enabled by default).
- `PROVIDER=cursor` — Cursor (optional provider in `ai-usage-monitor`; produces no output unless
  enabled in settings and signed in).

```sh
PROVIDER=codex
jq -e --arg provider "$PROVIDER" --argjson max_age 900 '
  select(type == "object")
  | ."ai-usage-monitor.prefs.v4".enabledProviders as $enabled
  | select(($enabled | type != "array") or ($enabled | index($provider) != null))
  | "local::\($provider)::default" as $key
  | select((."ai-usage-monitor.errors.v5"[$key] // null) == null)
  | ."ai-usage-monitor.snapshots.v4"[$key]
  | select(
      type == "object"
      and (.lowestRemaining | type == "number" and . >= 0 and . <= 1)
      and (.fetchedAt | type == "number")
      and ((now - (.fetchedAt / 1000)) <= $max_age)
    )
  | {
      provider: $provider,
      usedPercent: ((1 - .lowestRemaining) * 1000 | round / 10),
      remainingPercent: (.lowestRemaining * 1000 | round / 10),
      fetchedAt,
      nextResetMs,
      buckets: [
        (.groups // [])[]
        | (.buckets // [])[]
        | select(.remainingFraction | type == "number" and . >= 0 and . <= 1)
        | {
            id,
            window,
            usedPercent: ((1 - .remainingFraction) * 1000 | round / 10),
            remainingPercent: (.remainingFraction * 1000 | round / 10),
            resetMs
          }
      ]
    }
' "${HERDR_APP_HOME:-$HOME/.config/herdr-app}/shared.json"
```

Apply the fail-closed launch guard to the JSON output:

```sh
printf '%s\n' "$quota_json" | jq -e '(.usedPercent | type == "number") and .usedPercent < 90' >/dev/null || exit 1
```

1. Set `PROVIDER` to the target provider (`codex`, `antigravity`, or `cursor`) and run the query.
2. Abort the launch if the command exits non-zero, prints nothing, or reports `usedPercent >= 90`.
3. If a snapshot is stale because Herdr App was hidden or minimized, trigger an asynchronous refresh
   with `herdr-app do ai-usage-monitor.refresh` (only when Herdr App is running) and re-read
   `shared.json` once; still abort if no fresh reading appears.

## Gotchas

- **Invoking the retired `herdr` TUI CLI** — running `herdr` targets a separate legacy server
  instead of Herdr Core. Use `hc` and `herdr-app` only, and refuse control commands when
  `HC_TERMINAL_ID` is empty.
- **Launching bare `herdr-app`** — running `herdr-app` without a subcommand opens or raises the GUI
  rather than inspecting state. Use `--skill`, `ls`, or `status` from the bundled reference.
- **Inferring completion without OSC 7501** — a CLI that has not reported OSC 7501 (for example, an
  unauthenticated onboarding screen) stays `running` with no status in `hc`. Keep inspecting it
  directly instead of declaring it finished.
- **Missing CLI on `PATH`** — `hc` or `herdr-app` may be unavailable in the agent's shell. Report
  the missing binary and stop.
- **Inverting remaining and used percentages** — `ai-usage-monitor.snapshots.v4` stores
  `lowestRemaining` and `summary` as remaining headroom, not usage. Always compute `usedPercent`
  from `1 - lowestRemaining` before comparing against the 90% threshold.
- **Trusting stale or errored cached snapshots** — `shared.json` retains snapshots after a provider
  is disabled, when Herdr App stops polling, or on transient HTTP errors recorded in
  `ai-usage-monitor.errors.v5`. Keep the `enabledProviders`, error, and `max_age` filters active,
  and avoid calling `herdr-app do ai-usage-monitor.refresh` on every check to prevent provider HTTP
  429 rate limits.

## Constraints

- Issue `hc` and `herdr-app` control commands only inside a Herdr Core / Herdr App session with a
  non-empty `HC_TERMINAL_ID`.
- Never invoke the retired `herdr` TUI binary.
- Use the installed `hc --skill` and `herdr-app --skill` output as the sole reference for control
  commands.
- Use only the commands needed for the user's request, and never stop or restart the user's server
  or app.
- Fail closed on quota checks: never launch or relaunch an agent when the quota query returns
  nothing, fails, or reports `usedPercent >= 90`.
