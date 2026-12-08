# ADR-017 — Bun pour les paquets globaux

- **Statut** : accepté
- **Date** : 2026-01
- **Commits** : `8e91200`
- **Révision** : 2026-12-03

## Contexte

Les paquets npm globaux avaient été confiés à pnpm. L'articulation entre le
répertoire global de pnpm (`PNPM_HOME`, `pnpm setup`) et les shims Volta a
demandé une série de correctifs successifs sur l'ordre des cibles et
l'exportation des variables, sans jamais devenir fiable en CI.

## Décision

Adopter Bun comme gestionnaire cible des paquets npm installés globalement par le dépôt.
La migration des installations existantes est progressive : chaque paquet conserve son
installation actuelle jusqu'à sa migration explicite. Volta reste le gestionnaire de Node
conformément à l'ADR-016 ; installer un paquet avec Bun ne signifie pas qu'il s'exécute avec Bun.

Les versions des dépendances npm sont déclarées dans `package.json` et changent par le dépôt.
`make update` récupère ces changements puis `make install` installe les dépendances selon
le lockfile. Cette cible ne lance plus de mise à jour des paquets globaux.

## Conséquences

- Chaque migration vérifie le runtime requis, la version et le binaire effectivement résolu dans
  le `PATH`, ainsi que le comportement de réinstallation, avant de retirer l'ancien chemin.
- Les paquets non migrés continuent d'utiliser leurs mécanismes existants ; aucun nettoyage global
  n'est implicite.
- Les mutations globales Bun passent par `make install` / `make update` ; il n'y a plus de graphe
  d'orchestration parallèle.

## Alternatives écartées

- pnpm en global : source du problème, retiré.
- npm ou Volta pour les nouveaux paquets globaux : maintient plusieurs mécanismes cibles.
- Installation par Homebrew des CLI Node : version découplée du runtime du
  projet.
