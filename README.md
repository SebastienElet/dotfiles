# Dotfiles

A macOS development setup with Fish and Starship in WezTerm, Neovim with LazyVim,
and Catppuccin themes in WezTerm and Neovim. It includes OrbStack for containers,
command-line tools such as ripgrep and Lazygit, and shared instructions and skills
for AI coding agents.

## Get started

On macOS with Homebrew installed, clone the repository into `~/.dotfiles` and run the base install.

```bash
git clone --depth 1 https://github.com/SebastienElet/dotfiles.git ~/.dotfiles &&
  cd ~/.dotfiles &&
  make install
```

Run the Make targets from `~/.dotfiles`.

| Command         | What it does                                                                                        |
| --------------- | --------------------------------------------------------------------------------------------------- |
| `make install`  | Installs the packages in [Brewfile](Brewfile) and deploys configuration and agent skills with Stow. |
| `make optional` | Runs the base install and adds tools and apps from [Brewfile.optional](Brewfile.optional).          |
| `make update`   | Pulls the latest changes, upgrades installed packages and plugins, and reapplies the configuration. |

Stow refuses to overwrite conflicting files in your home directory. On `main`,
`make update` can commit and push changes to the agent skills and Neovim lockfiles.

`make install` also installs `agent-browser` at the exact version in `package.json`
and downloads Chrome for Testing into `~/.agent-browser/browsers`. The CLI reuses
an already downloaded Chrome version; a newer stable Chrome is downloaded when available.
Stow exposes the CLI at `~/.local/bin/agent-browser` (on the managed Fish `PATH`)
and its upstream discovery skill to Codex, Claude Code, Cursor and Antigravity.
The skill loads version-matched instructions with `agent-browser skills get core`.
Use this CLI for browser automation; generic web reading keeps the
[Agent-Reach route](docs/adr/031-lecture-web-agent-reach.md).

## Repository layout

- [`home/`](home/) mirrors the paths that Stow links into your home directory.
- [`harness/`](harness/) holds shared agent instructions and skills.

The [Makefile](Makefile) is the entry point for installation and updates.
Bun installs the agent packages declared in [`package.json`](package.json) using
[`bun.lock`](bun.lock). The lock retains their required transitive dependencies,
including Zod; dotfiles does not use Zod directly.
See the [architecture decision records](docs/adr/README.md) for the
[installer design](docs/adr/001-makefile-installateur.md) and
[repository boundaries](docs/adr/038-frontieres-home-harness-tooling.md).
The [GitHub Actions workflows](.github/workflows/) define the CI checks.

## ADR reviewer

The repository-scoped `adr-conformance-reviewer` has separate definitions for
[Claude Code](.claude/agents/adr-conformance-reviewer.md) and
[Codex](.codex/agents/adr-conformance-reviewer.toml).
[Claude Code](https://code.claude.com/docs/en/sub-agents#write-subagent-files)
uses the Markdown body as its prompt;
[Codex](https://developers.openai.com/codex/subagents/#custom-agent-file-schema)
requires a `developer_instructions` string in TOML. Neither documented agent format
provides a shared prompt-file include.

Prompt duplication is retained for both consumers ([#953](https://github.com/SebastienElet/dotfiles/issues/953)).
Synchronization remains manual, with a risk of drift, to avoid adding a generator
or a CI content comparison to this configuration repository.
