---
name: herdr
description: >
  Control Herdr App, Herdr Core, or Herdr TUI sessions from inside a managed terminal. Use only
  when the user explicitly mentions Herdr or asks to inspect or control spaces, workspaces, tabs,
  panes, commands, or another agent. Requires an unambiguous Herdr Core or Herdr TUI session
  context.
metadata:
  category: ops
---

# Herdr

## Overview

Herdr ships its operating instructions with the installed CLIs (`hc` and `herdr-app` for Herdr Core
and Herdr App; `herdr` for Herdr TUI). During coexistence, select the CLI strictly from the current
session's environment so no command targets a homonymous session on the other runtime.

## Usage

Use this skill when the user explicitly asks to inspect or control a Herdr terminal, pane, tab,
space, workspace, or another agent.

## Steps

1. Inspect both session markers before running any control command: `HC_TERMINAL_ID` (non-empty in
   Herdr Core / Herdr App) and `HERDR_ENV` (exactly `1` in Herdr TUI).
2. If both markers are set, report the ambiguous dual-runtime context and stop without issuing
   control commands. If neither marker is set, report that the agent is outside Herdr and stop.
3. In a Herdr Core / Herdr App session (`HC_TERMINAL_ID` non-empty and `HERDR_ENV` not `1`):
   - Run `hc --skill` and read its output for terminal and agent operations (listing, reading,
     messaging, waiting, starting, or stopping). If the command fails or prints no instructions,
     report the failure and stop.
   - Run `herdr-app --skill` only when the request inspects or changes window layout, spaces, tabs,
     panes, or focus. Never launch bare `herdr-app` to inspect state.
   - Never invoke the legacy `herdr` TUI binary in this context.
4. In a Herdr TUI session (`HERDR_ENV` exactly `1` and `HC_TERMINAL_ID` empty):
   - Run `herdr --skill` and read its output. If the command fails or prints no instructions, report
     the failure and stop.
   - Never invoke `hc` or `herdr-app` in this context.
5. Follow the selected bundled instructions for only the requested operation. When a terminal in
   `hc` reports no OSC 7501 status, treat it as live and accessible without inferring completion.

## Gotchas

- **Cross-talking during TUI/App coexistence** — running `herdr` from a Herdr Core terminal, or
  `hc`/`herdr-app` from Herdr TUI, can target a homonymous workspace on the wrong server. Route
  strictly from `HC_TERMINAL_ID` versus `HERDR_ENV=1`.
- **Ambiguous nested environment** — inheriting both `HC_TERMINAL_ID` and `HERDR_ENV=1` leaves the
  owning runtime uncertain. Stop and report both markers instead of guessing.
- **Launching bare `herdr-app` or `herdr`** — running either binary without a subcommand opens or
  raises a UI rather than inspecting state. Use `--skill`, `ls`, or `status` from the bundled
  reference.
- **Inferring completion without OSC 7501** — a CLI that has not reported OSC 7501 (for example, an
  unauthenticated onboarding screen) stays `running` with no status in `hc`. Keep inspecting it
  directly instead of declaring it finished.
- **Missing CLI on `PATH`** — `hc`, `herdr-app`, or `herdr` may be unavailable in the agent's shell.
  Report the missing binary and stop.

## Constraints

- Operate only inside an unambiguous Herdr-managed session (`HC_TERMINAL_ID` or `HERDR_ENV=1`, never
  both, never neither).
- Never invoke `herdr` from a Herdr Core / Herdr App session, and never invoke `hc` or `herdr-app`
  from a Herdr TUI session.
- Use the installed binary's `--skill` output as the sole command reference for the selected
  runtime.
- Use only the commands needed for the user's request, and never stop or restart the user's server
  or app.
