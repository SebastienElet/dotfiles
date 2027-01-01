# ADR-023 — CI de lint et smoke minimal macOS

- **Statut** : accepté
- **Date** : 2026-08
- **Révision** : 2027-01-01 — exception documentée pour le workflow de mise à jour des skills tierces hors npm (#1123).
- **Issue** : [#776](https://github.com/SebastienElet/dotfiles/issues/776)

## Contexte

Les workflows spécialisés couvrent lint, types, tests et déploiements. L'architecture cible
de l'[ADR-001](001-makefile-installateur.md) réduit cette vérification au poste réellement utilisé
et à un lint CI minimal.

## Décision

Le smoke macOS cible est manuel : la preuve retenue est `make` qui passe sur le Mac de Sébastien.
La CI cible comporte un seul workflow Ubuntu de lint shellcheck/gitleaks, en moins d'une minute.
Par exception documentée dans l'[ADR-008](008-lockfile-plugins-versionne.md), un workflow
hebdomadaire minimal (`.github/workflows/update-third-party-skills.yml`, Actions épinglées par
SHA, sans script versionné ni test de configuration) complète Dependabot pour les skills tierces
hors npm avec le même refroidissement de trois jours.

## Conséquences

La migration des workflows est différée. Cette décision ne prouve ni un `make` réussi aujourd'hui
ni la durée de la future CI. Le smoke manuel ne couvre que le Mac de Sébastien.
