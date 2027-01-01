---
name: herdr
description: >
  Control Herdr App and Herdr Core sessions from inside a managed terminal. Use only when the user
  explicitly mentions Herdr or asks to inspect or control spaces, workspaces, tabs, panes, commands,
  or another agent. Requires an active Herdr Core session (non-empty HC_TERMINAL_ID).
metadata:
  category: ops
---

# Herdr

## Overview

Herdr ships its operating instructions with the installed CLIs (`hc` for Herdr Core terminals and
agents; `herdr-app` for Herdr App layout and focus). Load the bundled skill from the installed
binary before issuing control commands.

## Usage

Use this skill when the user explicitly asks to inspect or control a Herdr terminal, pane, tab,
space, workspace, or another agent.

## Steps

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

## Constraints

- Operate only inside a Herdr Core / Herdr App session with a non-empty `HC_TERMINAL_ID`.
- Never invoke the retired `herdr` TUI binary.
- Use the installed `hc --skill` and `herdr-app --skill` output as the sole command reference.
- Use only the commands needed for the user's request, and never stop or restart the user's server
  or app.
