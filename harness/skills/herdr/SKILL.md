---
name: herdr
description: >
  Control Herdr, a terminal multiplexer for coding agents. Use only when the user explicitly
  mentions Herdr or asks to use it to inspect or control panes, tabs, workspaces, commands, or
  another agent. Requires HERDR_ENV=1.
metadata:
  category: ops
---

# Herdr

## Overview

Herdr ships its operating instructions with the CLI. Read the bundled skill for the installed version.

## Usage

Use this skill when the user asks, for example, to inspect a Herdr pane.

## Steps

1. Check that `HERDR_ENV` is exactly `1`. Otherwise, report that the agent is outside Herdr and stop.
2. Run `herdr --skill` and read its output. If the command fails or prints no instructions, report the failure and stop.
3. Use the bundled instructions for the requested Herdr operation.

## Gotchas

- Herdr may be installed outside a managed pane. Check `HERDR_ENV` before using its commands.
- The agent's shell may lack `herdr` on its path. Report the missing CLI if the command cannot run.
- Command syntax can change across releases. Read the bundled instructions before issuing control commands.

## Constraints

- Operate only inside a Herdr-managed pane.
- Use only the commands needed for the user's request.
- Use the installed binary as the source for Herdr command reference.
