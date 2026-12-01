# ADR-041 — Installation et configuration sans tests, outils externalisés

- **Statut** : accepté
- **Date** : 2026-08
- **Révision** : 2026-12-01
- **Issue** : [#776](https://github.com/SebastienElet/dotfiles/issues/776)

## Contexte

Les utilitaires locaux et leurs tests alourdissent les changements de configuration.
Le dépôt doit rester dans le cadre simple de l'[ADR-001](001-makefile-installateur.md).

## Décision

- Pas de tests sur l'installation ni sur la configuration ; la validation cible est le smoke
  manuel défini dans l'[ADR-023](023-ci-lint-et-installation.md).
- Éviter les scripts. Un outil nécessaire vit dans son propre dépôt et s'installe via le
  Brewfile ou le Makefile.

## Conséquences

Le retrait des scripts et des tests existants viendra dans des PR séparées. Cette révision
documentaire ne les supprime pas.
