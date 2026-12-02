# Dotfiles

These dotfiles support macOS only. Linux, containers, and GitHub Codespaces are unsupported.

## Install

Homebrew is required.

```bash
cd && \
  git clone --depth 1 https://github.com/SebastienElet/dotfiles.git .dotfiles && \
  cd .dotfiles && \
  make install
```

Cloning fails if `~/.dotfiles` already exists and is not empty. For an existing
checkout, use the manual install below.

## Manual install

```bash
cd ~/.dotfiles && make install
```

Install the optional profile with `make optional`.

[Herdr](https://herdr.dev/docs/install/) is optional. Install the agent multiplexer
with `brew install herdr` on macOS ARM64, using the official Homebrew formula.

Persistent deployments must use the canonical checkout at `~/.dotfiles` as their source.
For exceptional validation from a worktree, use isolated destinations and invoke only
Stow with an explicit temporary target; an isolated `HOME` alone
does not sandbox global installers. If a user link must temporarily target the worktree,
record its destination and intended canonical source, then run
`git worktree lock --reason 'temporary deployment source' /absolute/worktree/path`
before deploying. Keep the lock until the change is integrated into the canonical checkout,
the affected links are explicitly repointed there, and their resolved targets are verified.
Only then run `git worktree unlock /absolute/worktree/path` and allow cleanup.
The plugin does not detect deployed links or copy, repoint, or repair them automatically.

The unused issue launcher and its companion skill have been retired. For an existing installation,
inspect `herdr plugin list`, then disable and unlink only `dotfiles.issue-worktree` with
`herdr plugin disable dotfiles.issue-worktree` and `herdr plugin unlink dotfiles.issue-worktree`.
Remove the `herdr-issue-worktree` skill symlinks under `~/.claude/skills`, `~/.cursor/skills` and
`~/.agents/skills` only after verifying that they target the retired source. Existing worktrees,
agent sessions and launcher state are retained; deployment does not perform this removal.

Install [Grok Bot](https://x.ai/bot) independently with
`brew install --cask grok-bot` (macOS 12 or newer, Apple Silicon
or Intel), using the official Homebrew `grok-bot` cask.

Install the Node development toolchain independently with `brew install volta && volta install node@$(bun -p "require('./package.json').volta.node") pnpm@12.15.0`.

## AssertLedger

[AssertLedger](https://github.com/hoklims/assertledger) qualifies regression tests against a
declared fault and neutral control. Install it independently
with `. ./node_modules/@sebastienelet/agent-skills/skills/assertledger/version.env && bun install --global --exact --ignore-scripts "assertledger@$ASSERTLEDGER_VERSION" && bun tooling/install-assertledger.ts "$PWD" "$HOME"` on macOS. Its stable absolute entry is
`$HOME/.local/bin/assertledger`. The generated launcher directly executes the exact Volta-managed
Node from `package.json` on the installed `dist/cli.js`, without relying on Node in the caller's PATH
or installing anything at launch. It requires that runtime and the pinned global Bun package;
rerun the installation after updating the Node pin to refresh the launcher. Installation preserves
and reports a conflicting destination.

Start with
`"$HOME/.local/bin/assertledger" --version` and
`"$HOME/.local/bin/assertledger" doctor /path/to/repository --json`.
The Git `check` workflow accepts committed dependency-free JavaScript `node:test` regressions;
Ce workflow ne qualifie pas les suites TypeScript/Bun de ce dépôt. Repository symlinks can
also cause the static diagnostic to refuse a checkout. Execution requires an explicitly chosen
backend; installation does not initialize projects or register an MCP server.

## Checks

### Contributing from a worktree

- Add workstation configuration under `home/` and validate with the tool's native check and `bun test tooling/deployment-*.test.ts`.
- Add packages to their Brewfile; Bun dependencies belong in `package.json` and `bun.lock`, validated by a frozen install.
- Change generic skills in [agent-skills](https://github.com/SebastienElet/agent-skills), run its checks, then update the locked Git revision with `bun update @sebastienelet/agent-skills`; repository skills stay in `.agents/skills/`.
- Change extracted tools in their own repositories ([Arnes](https://github.com/SebastienElet/arnes), [agent-handoff](https://github.com/SebastienElet/agent-handoff), [agent-experiments](https://github.com/SebastienElet/agent-experiments), [agent-reach-adapter](https://github.com/SebastienElet/agent-reach-adapter), [proof-integrity-review](https://github.com/SebastienElet/proof-integrity-review), [agent-measure](https://github.com/SebastienElet/agent-measure)); run their checks before updating the dotfiles consumer.
- Resume work with the published `handoff` skill from agent-handoff: it writes a resume prompt; the user or enclosing workflow starts the next session.

For explicitly enrolled non-interactive Codex tasks, the opt-in
[task supervisor](docs/superviseur.md) persists the mandate and checkpoint outside the worktree,
starts fresh sessions after a handoff, and bounds capacity waits. Install it from the canonical
checkout with `cargo build --locked --release --manifest-path tooling/agent-supervisor/Cargo.toml --bin agent-supervisor && bun tooling/deploy-link.ts "$PWD/tooling/agent-supervisor/target/release/agent-supervisor" "$HOME/.local/bin/agent-supervisor"`; it does not attach to existing interactive sessions.

Before format, lint or typecheck, stage every new file in the intended change with
explicit pathspecs (`git add -- path/to/new-file` after replacing the example path).
Stop if staging fails. TypeScript lint/format select indexed paths via
[`tracked-typescript-paths.ts`](tooling/tracked-typescript-paths.ts); Prettier and
CSpell include indexed skill Markdown via
[`skill-markdown-paths.ts`](tooling/skill-markdown-paths.ts). Untracked files may
therefore be absent from these checks; the commands inspect working-tree contents,
so refresh the index after subsequent edits before committing.

```bash
bun install --frozen-lockfile
bun tooling/check-prettier.ts --check "**/*.{yml,yaml,md,json}"
bun tooling/check-cspell.ts
bun run lint
bun run typecheck
bun run format:typescript:check
bun run test
bun tooling/check-scripts.ts shell
bun tooling/check-scripts.ts fish-syntax
bun tooling/check-scripts.ts fish-format
luacheck home/.config/nvim --no-unused-args --no-max-line-length --globals vim
luacheck home/.config/wezterm/wezterm.lua --no-max-line-length
actionlint
```

## Architecture decisions

Structural choices — installer, shell, editor, container runtime, agent
instructions — are recorded as ADRs in [`docs/adr/`](docs/adr/README.md), one
file per decision, reconstructed from the git history. Only decisions still in
force are recorded; superseded ones survive as the "Alternatives écartées"
section of whichever decision replaced them.

Read the relevant ADR before changing one of these choices, and add a new ADR
when making one.

## Repository layout

Placement follows [ADR-038](docs/adr/038-frontieres-home-harness-tooling.md).

- `home/` mirrors the destination-relative paths of files deployed under `$HOME`.
- `harness/` contains instructions and capabilities shared across agent harnesses.
- `tooling/` contains maintained local applications and extensionless kebab-case executables.
- Tool-mandated integration paths and repository entry points remain at the root.

## Arnes Doctor

`make install` déploie le manifeste Arnes ; le paquet npm publié fournit le lanceur.
Les hooks sont installés manuellement ; Arnes vérifie leur configuration sans les modifier.
Le [guide Arnes](docs/arnes.md) décrit les diagnostics et leurs limites.
L’[index documentaire](docs/README.md) couvre aussi Agent-Reach et les évaluations du harnais.

## Harness project export

Generate the portable user-harness Markdown snapshot used by ChatGPT Projects, Claude Projects,
Gemini, or notebook tools:

```bash
arnes export
arnes export --check
```

Upload every Markdown file from `.harness-export/`, including `00-MANIFEST.md`. The directory is a
temporary ignored build artifact: never edit or commit it. The check command performs no writes and
fails when local sources, bundles, or the manifest drift, or when an obsolete artifact remains.

L’export contient les sources non ignorées sous `harness/`, sauf l’index généré des skills et
les métadonnées du système, ainsi que les déclarations de hooks dans `home/.arnes.yaml`.
La sélection des sources et ses tests appartiennent au paquet Arnes publié.
