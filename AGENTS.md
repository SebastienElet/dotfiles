# Dotfiles Agent Instructions

This file is the canonical repository instruction source and takes precedence over agent adapters.
Follow the target in [ADR-001](docs/adr/001-makefile-installateur.md): Low Tech, Low Complexity,
Low Human, Low Cost. Migration follows in separate PRs.

- Keep only `Makefile`, `Brewfile` and `Brewfile.optional` without version pins, configurations under `home/`,
  minimal `install.sh`, `README`, `package.json` and `bun.lock` for npm dependencies at exact versions,
  `harness/`, `docs/adr/`, one Ubuntu CI workflow (shellcheck/gitleaks, under one minute), and Dependabot for Actions.
- Makefile is only an entry point with three targets: `install`, `optional`, `update`.
- GNU Stow creates symlinks from `home/` and refuses conflicts.
- Volta manages the exact Node version.
- Avoid scripts. A necessary tool belongs in its own repository and installs through Brewfile or Makefile.
- Any other layer (orchestrator, language, lockfile, workflow) requires Sébastien's approval.
- No installation or configuration tests. Validation is a successful `make` on Sébastien's Mac.
- Pin exact versions only for npm, Actions and Node through Volta; pin Actions by SHA with a version comment.
- Target about 1,500 lines outside `home/`, excluding generated lockfiles; CI enforcement comes later.
- Change an ADR only when its decision changes; update the existing ADR instead of creating a replacement.
- Write commit messages and PR titles in English as Conventional Commits (`type(scope): summary`); PR descriptions may stay in French.
