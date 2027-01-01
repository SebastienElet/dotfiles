---
name: dotfiles
description: >
  Apply this repository's conventions for configuration, symlinks, platform differences, and tool
  installation. Use when editing Makefile, Brewfile, Stow home/, or any file managed from here. Make
  sure to use it whenever a change lands in this repository, even if the request names a single
  application.
metadata:
  category: ops
---

# Dotfiles Guidelines

## Overview

Apply this repository's conventions when changing managed configuration, symlinks, or tool
installation. The Makefile owns installation and upgrade through three targets: `install`,
`optional`, and `update`. GNU Stow deploys `home/` and refuses conflicts.

## Skill deployment

| Kind                             | Source / edit here                                                                                                                                                                                                                      | Deployed by                                                                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Generic user skills              | [agent-skills](https://github.com/SebastienElet/agent-skills), acquired by Bun from Git and locked in `bun.lock`                                                                                                                        | `make install` Stow `--restow` via `harness/stow/npm-skills` into Claude/Cursor/Agents/Gemini skills dirs                  |
| handoff / proof-integrity-review | `@sebastienelet/agent-handoff` / `@sebastienelet/proof-integrity-review` (exact versions in `package.json`)                                                                                                                             | same Stow packages dir; `make update` does **not** bump them                                                               |
| archify                          | companion in `harness/skills/archify/`; upstream resources from `archify-upstream` in `package.json`                                                                                                                                    | Stow via versioned links under `home/`                                                                                     |
| herdr                            | bridge in `harness/skills/herdr/`; loads `hc --skill` and `herdr-app --skill` inside a Herdr Core / Herdr App session                                                                                                                   | Stow via versioned links under `home/`                                                                                     |
| agent-browser                    | discovery skill from `agent-browser` at an exact version in `package.json`; instructions from `agent-browser skills get core`                                                                                                           | Stow via versioned links under `home/` to `node_modules/agent-browser/skills/agent-browser`                                |
| design-taste-frontend            | [taste-skill](https://github.com/Leonxlnx/taste-skill), declared at an exact commit in `package.json` and locked in `bun.lock` (single source of truth in `dotfiles`; updated via weekly GitHub Actions workflow with a 3-day cooldown) | Stow via versioned links under `home/` to `node_modules/design-taste-frontend/skills/taste-skill`                          |
| impeccable                       | [impeccable](https://github.com/pbakaus/impeccable), pinned tag archive in `package.json` and locked in `bun.lock` (updated via weekly GitHub Actions workflow with a 3-day cooldown)                                                   | Stow via versioned links under `home/` to `node_modules/impeccable/.{claude,cursor,agents,gemini,agent}/skills/impeccable` |
| Repository project skills        | `.agents/skills/`                                                                                                                                                                                                                       | checkout discovery only (not Stow to `$HOME`)                                                                              |

## Usage

Use this skill before editing managed configuration or changing how a tool is installed.
Examples: add a managed CLI, deploy a home configuration, or gate a platform-specific setting.

## Steps

1. Inspect the relevant ADRs, the Makefile targets, and both the source and destination of every
   affected deployment.
2. Put package installs in `Brewfile` or `Brewfile.optional`. Put Bun dependencies in `package.json`
   with exact versions (except `@sebastienelet/agent-skills`, refreshed by `make update`). Never
   introduce a second install graph beside the Makefile.
3. Keep deployed configurations under `home/` and shared agent instructions and skills under
   `harness/` (ADR-038). Stow deploys `home/` with `--no-folding` and refuses conflicting destinations.
4. Preserve correct destinations silently and reject divergent links or files. Do not extend Fisher,
   Git, or instruction assembly helpers into a general repair mechanism.
5. Keep workstation installation macOS-only (`install.sh`, Homebrew). Portable checks may run on
   Linux CI; do not assume a runtime exists merely because one runner provides it.
6. Persistent deployments use the canonical checkout at `~/.dotfiles`. For exceptional validation,
   prefer isolated destinations. If a user link must temporarily use a worktree, record its
   destination and canonical replacement source, and lock the worktree with
   `git worktree lock --reason 'temporary deployment source' /absolute/worktree/path` before
   deploying. Keep it locked until the change is integrated into the canonical checkout, explicitly
   redirect the affected links there, verify their resolved targets, then unlock it. Herdr cleanup
   does not discover or repair deployed links.
7. Validate declarative changes with the tool's native check (for example `brew bundle check`,
   Stow dry-run behavior, `fish --no-execute`, or `fish_indent --check`). Never add installation or
   configuration tests, extend an existing test suite, or add a test step in CI. Validation remains
   a successful `make` on Sébastien's Mac (ADR-023 manual smoke / ADR-041).

## Gotchas

- **Running a global package manager directly** — bypasses reproducible setup; put its command in
  the Makefile or Brewfile.
- **Treating isolated HOME as an install sandbox** — Homebrew and application installers can
  mutate global state; exclude those dependencies from fixture execution.
- **Leaving a formula in two places** — a Brewfile entry and a duplicate install step compete;
  keep a single declaration.
- **Linking inside an existing directory** — changes an unexpected destination; rely on Stow
  conflict refusal and inspect divergent state before a separate reconstruction.
- **Reintroducing Moon or a second task graph** — the install entrypoint is Make only (ADR-001).

## Constraints

- Write documentation in English except under docs/, whose instructions require French.
- Never run a global package-manager installation outside the repository's declared Makefile or
  Brewfile path.
- Never delete or overwrite a divergent symlink destination as an implicit installation repair.
- Never run installation with global side effects from a worktree or fixture HOME.
- Preserve macOS installation boundaries and every existing Linux check affected by the change.
- Keep package inventories canonical and use native syntax/configuration checks instead of
  installation or configuration tests.
- Do not create `moon.yml`, call `moon`, or document Moon as the install owner.
