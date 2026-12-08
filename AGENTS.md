# Dotfiles Agent Instructions

This file is the canonical **repository** instruction source (layout, Makefile, CI target) and takes
precedence over agent adapters. Global persona and cross-project rules live in
[`harness/AGENTS.md`](harness/AGENTS.md) and are Stow-deployed to agent homes — edit that file for
user-global guidance, not this one.

Follow the target in [ADR-001](docs/adr/001-makefile-installateur.md): Low Tech, Low Complexity,
Low Human, Low Cost. Migration follows in separate PRs. Multi-workflow CI and retained Fish/lint
gates are still present; the single Ubuntu shellcheck/gitleaks workflow under one minute remains
the [ADR-023](docs/adr/023-ci-lint-et-installation.md) target.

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
- Before push, run `bun --config=/dev/null --no-env-file tooling/check-floating-sources.ts` and
  `bun --config=/dev/null --no-env-file tooling/check-stale-patterns.ts` when touching install
  paths, workflows, package manifests, or agent instructions.
