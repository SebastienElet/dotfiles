# ADR-001 — Make + Brewfile + Stow

- **Statut** : accepté
- **Date** : 2026-08
- **Révision** : 2026-12-01
- **Issue** : [#776](https://github.com/SebastienElet/dotfiles/issues/776)

## Contexte

Les couches d'orchestration et de vérification rendent les corrections simples trop coûteuses.
Le cadre retenu est 4L : Low Tech, Low Complexity, Low Human, Low Cost.

## Décision

Le `Makefile` cible est seulement un point d'entrée à trois cibles : `install`, `optional`, `update`.
Homebrew installe les paquets déclarés dans les Brewfiles selon l'[ADR-002](002-homebrew-source-unique.md).
GNU Stow crée les liens depuis `home/` et refuse les conflits selon l'[ADR-003](003-deploiement-par-symlinks.md).
Volta reste le gestionnaire de la version exacte de Node.

Le dépôt cible ne contient que `Makefile`, `Brewfile` et `Brewfile.optional` sans versions,
les configurations sous `home/`, un `install.sh` minimal, `README`, `package.json` et `bun.lock`
pour les dépendances npm en versions exactes, `harness/`, `docs/adr/`, un seul workflow CI Ubuntu
et Dependabot pour les Actions.

Toute autre couche (orchestrateur, langage, lock, workflow) demande l'accord de Sébastien.
Le plafond cible est d'environ 1 500 lignes hors `home/`, fichiers de verrou générés exclus ;
son contrôle CI sera mis en place plus tard.

## Conséquences

Cette révision fixe l'architecture cible. La migration de Moon, des scripts, des tests et des
workflows viendra dans des PR séparées ; cette PR reste documentaire. Le plafond de lignes
n'est pas encore contrôlé. La validation visée est décrite dans l'[ADR-023](023-ci-lint-et-installation.md).
