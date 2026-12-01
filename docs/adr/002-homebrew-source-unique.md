# ADR-002 — Homebrew comme gestionnaire des paquets

- **Statut** : accepté
- **Date** : 2026-08
- **Révision** : 2026-12-01
- **Issue** : [#776](https://github.com/SebastienElet/dotfiles/issues/776)

## Contexte

Les profils macOS ont besoin d'un inventaire de paquets simple, directement lu par Homebrew.

## Décision

Dans l'architecture cible de l'[ADR-001](001-makefile-installateur.md), Homebrew Bundle installe
les paquets depuis `Brewfile` et `Brewfile.optional`, sans versions épinglées et sans
`homebrew.lock.json`.

Les versions exactes sont réservées aux dépendances npm dans `package.json` et `bun.lock`,
aux Actions GitHub par SHA avec commentaire de version, et à Node géré par Volta.

## Conséquences

Le verrou Homebrew et ses contrôles seront retirés lors de la migration, dans une autre PR.
La cible ne garantit pas de réinstaller une version Homebrew historique.
