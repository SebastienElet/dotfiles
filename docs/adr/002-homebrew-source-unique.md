# ADR-002 — Homebrew comme gestionnaire des paquets

- **Statut** : accepté
- **Date** : 2026-08
- **Révision** : 2026-12-14
- **Issue** : [#776](https://github.com/SebastienElet/dotfiles/issues/776)

## Contexte

Les profils macOS ont besoin d'un inventaire de paquets simple, directement lu par Homebrew.

## Décision

Dans l'architecture cible de l'[ADR-001](001-makefile-installateur.md), Homebrew Bundle installe
les paquets depuis `Brewfile` et `Brewfile.optional`, sans versions épinglées et sans
`homebrew.lock.json`.

Les versions exactes sont réservées aux dépendances npm dans `package.json` et `bun.lock`,
aux Actions GitHub par SHA avec commentaire de version, et à Node géré par Volta.

Sur macOS ARM64, le Makefile épingle aussi le plugin Herdr de nettoyage des worktrees
à un tag Git publié dans une release de sources immuable. Herdr compile et enregistre
le plugin. [Décision de distribution du plugin](https://github.com/SebastienElet/herdr-worktree-cleanup/blob/e451e2559d8b893b3d4e15d52520d8a7611551f4/docs/adr/0001-native-rust-distribution.md)

## Conséquences

La cible ne garantit pas de réinstaller une version Homebrew historique.
