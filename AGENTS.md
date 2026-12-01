# Dotfiles Agent Instructions

This file is the canonical repository instruction source and takes precedence over agent adapters.
Follow the target in [ADR-044](docs/adr/044-simplicite-make-brewfile.md): Low Tech, Low Complexity,
Low Human, Low Cost. Migration follows in separate PRs.

- Keep only `Makefile`, `Brewfile` and `Brewfile.optional` without version pins, configurations under `home/`,
  minimal `install.sh`, `README`, one Ubuntu CI workflow (shellcheck/gitleaks, under one minute),
  and Dependabot for Actions.
- Avoid scripts. A necessary tool belongs in its own repository and installs through Brewfile or Makefile.
- Any other layer (orchestrator, language, lockfile, workflow) requires a new ADR approved by Sébastien.
- No installation or configuration tests. Validation is a successful `make` on Sébastien's Mac.
- Pin exact versions only for npm and Actions; pin Actions by SHA with a version comment.
- Target about 1,500 lines outside `home/`; CI enforcement comes later.
- Change an ADR only when its decision changes.
