# ADR-003 — Déploiement des configurations et rejeu

- **Statut** : accepté
- **Date** : 2026-08
- **Révision** : 2026-12-01
- **Révision** : 2026-12-08 — oracle CI du refus de conflit
- **Issue** : [#776](https://github.com/SebastienElet/dotfiles/issues/776)

## Contexte

Les configurations versionnées sous `home/` doivent être déployées sans écraser une destination
conflictuelle.

## Décision

Dans l'architecture cible de l'[ADR-001](001-makefile-installateur.md), GNU Stow crée les liens
symboliques depuis `home/`. Un conflit avec une destination existante est refusé ; la destination
est conservée et sa résolution reste explicite.

## Conséquences

GNU Stow déploie `home/`. La CI Platform checks plante un fichier non-symlink sur une
destination Stow et exige l'échec du déploiement sans écrasement.
