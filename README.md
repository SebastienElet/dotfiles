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

## Agent supervisor

`make install` builds `agent-supervisor` from the exact Git revision in the Makefile
with Rust 1.98.1 and deploys its LaunchAgent with Stow. The job monitors
`SebastienElet/agent-supervisor` in `--dry-run` mode, without sending webhooks.
It runs at login and every 120 seconds while the Mac is awake. Missed intervals
during sleep or an active pass are skipped. The CLI's exclusive lock also excludes
manual passes using the same state directory and mode.

Load the job after installation, or unload it before reloading a changed plist:

```sh
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.sebastienelet.agent-supervisor.plist"
launchctl print "gui/$(id -u)/com.sebastienelet.agent-supervisor"
launchctl bootout "gui/$(id -u)/com.sebastienelet.agent-supervisor"
```

The latest report is `~/Library/Logs/agent-supervisor.json`; failures go to
`~/Library/Logs/agent-supervisor.err`. Each pass replaces these logs. Read the
last persisted pass time (UTC) even if the latest attempt failed:

```sh
plutil -extract updated_at raw -o - "$HOME/.local/state/agent-supervisor/dry-run/state.json"
```

The job needs working `herdr`, `codexbar` and authenticated `gh` commands.
Installing the private source also requires GitHub SSH access. GitHub Actions
skips this private installation; verify it on the personal Mac.
Live webhook delivery remains a separate configuration decision.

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
