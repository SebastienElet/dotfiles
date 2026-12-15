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
