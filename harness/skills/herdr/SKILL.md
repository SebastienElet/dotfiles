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

For scriptable pre-launch quota checks, `ai-quota <provider>` reads the local default snapshot
persisted by Herdr App's `ai-usage-monitor` mod, prints the used percentage, and exits `0` only
when the provider is enabled, error-free, fresher than 15 minutes, and under 90% used.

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

Run `ai-quota <provider>` before launching or relaunching an agent (no `HC_TERMINAL_ID`
required). Supported providers:

- `codex` — Codex (enabled by default).
- `antigravity` — agy / Gemini quota pool (enabled by default; checks active Gemini buckets only,
  never Claude/GPT).
- `cursor` — Cursor (optional provider in `ai-usage-monitor`; exits non-zero unless enabled in
  settings and signed in).

```sh
ai-quota codex || exit 1
```

1. Call `ai-quota <provider>` with `codex`, `antigravity`, or `cursor`.
2. Abort the launch whenever `ai-quota` exits non-zero (disabled provider, active error, stale
   snapshot older than 15 minutes, missing or invalid snapshot, or usage at or above 90%) or when
   `ai-quota` is missing from `PATH`.
3. If a snapshot is stale because Herdr App was hidden or minimized, trigger an asynchronous
   refresh with `herdr-app do ai-usage-monitor.refresh` (only when Herdr App is running) and rerun
   `ai-quota <provider>` once; still abort if it exits non-zero.

## Gotchas

- **Invoking the retired `herdr` TUI CLI** — running `herdr` targets a separate legacy server
  instead of Herdr Core. Use `hc` and `herdr-app` only, and refuse control commands when
  `HC_TERMINAL_ID` is empty.
- **Launching bare `herdr-app`** — running `herdr-app` without a subcommand opens or raises the GUI
  rather than inspecting state. Use `--skill`, `ls`, or `status` from the bundled reference.
- **Inferring completion without OSC 7501** — a CLI that has not reported OSC 7501 (for example, an
  unauthenticated onboarding screen) stays `running` with no status in `hc`. Keep inspecting it
  directly instead of declaring it finished.
- **Missing CLI on `PATH`** — `hc`, `herdr-app`, or `ai-quota` may be unavailable in the agent's
  shell. Report the missing binary and stop without launching.
- **Bypassing `ai-quota` with raw `shared.json` reads** — `shared.json` stores remaining headroom
  rather than usage and retains snapshots for disabled, errored, or stale providers. Always gate
  launches through `ai-quota <provider>`, and avoid calling `herdr-app do ai-usage-monitor.refresh`
  on every check to prevent provider HTTP 429 rate limits.

## Constraints

- Issue `hc` and `herdr-app` control commands only inside a Herdr Core / Herdr App session with a
  non-empty `HC_TERMINAL_ID`.
- Never invoke the retired `herdr` TUI binary.
- Use the installed `hc --skill` and `herdr-app --skill` output as the sole reference for control
  commands.
- Use only the commands needed for the user's request, and never stop or restart the user's server
  or app.
- Fail closed on quota checks: never launch or relaunch an agent when `ai-quota <provider>` exits
  non-zero or is unavailable.
