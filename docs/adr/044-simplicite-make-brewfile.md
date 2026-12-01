# ADR-044 — Simplicité d'abord : Make et Brewfile

- **Statut** : accepté
- **Date** : 2026-12
- **Issue** : [#776](https://github.com/SebastienElet/dotfiles/issues/776)
- **Remplace** : [ADR-001](001-makefile-installateur.md), [ADR-023](023-ci-lint-et-installation.md) et [ADR-041](041-frontiere-automatisation-typescript-rust.md)

## Contexte

Les couches d'orchestration et de vérification rendent les corrections simples trop coûteuses.
Le cadre retenu est 4L : Low Tech, Low Complexity, Low Human, Low Cost.

Par exception aux règles de l'[index](README.md), cette décision reçoit un nouveau numéro ;
les trois ADR remplacés sont conservés, seul leur statut change, comme demandé dans l'issue.

## Décision

- Le dépôt cible ne contient que `Makefile`, `Brewfile` et `Brewfile.optional` sans versions,
  les configurations sous `home/`, un `install.sh` minimal, `README`, un seul workflow CI
  sur Ubuntu (lint shellcheck/gitleaks, moins d'une minute) et Dependabot pour les Actions.
- Éviter les scripts. Un outil vraiment nécessaire vit dans son propre dépôt et s'installe
  via le Brewfile ou le Makefile.
- Toute autre couche (orchestrateur, langage, lock, workflow) demande un nouvel ADR validé
  par Sébastien.
- Pas de tests sur l'installation ni sur la configuration. La preuve retenue sera `make`
  qui passe sur le Mac de Sébastien.
- Versions exactes seulement pour npm et les Actions ; pour les Actions, SHA accompagné
  d'un commentaire de version. Les Brewfiles restent sans versions.
- Le plafond cible hors `home/` est d'environ 1 500 lignes, à vérifier par la CI plus tard.
- Un ADR ne se modifie que si sa décision change.
- `AGENTS.md` est réduit à ces règles.

## Conséquences

Cette PR ne change que la documentation. La suppression effective de Moon, des scripts,
des tests et des workflows viendra dans des PR séparées. Le contrôle CI du plafond de lignes
est lui aussi différé ; ni ce plafond ni la durée de CI cible ne sont garantis aujourd'hui.
