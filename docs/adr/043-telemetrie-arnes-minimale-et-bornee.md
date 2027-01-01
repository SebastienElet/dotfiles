# ADR-043 — Retrait d’Arnes et de la mesure par hooks

- **Statut** : accepté
- **Date** : 2026-09
- **Révision** : 2026-12-06 — décision [#851](https://github.com/SebastienElet/dotfiles/issues/851)
- **Révision** : 2027-01-01 — retrait d’`agent-measure`, de ses hooks locaux et archivage du dépôt amont ([#1101](https://github.com/SebastienElet/dotfiles/issues/1101))

## Contexte

Arnes diagnostiquait la configuration des agents et exportait le harnais. Son manifeste
redécrivait les instructions et les skills déjà matérialisées par les liens du dépôt.
La mesure des hooks avait été extraite dans `@sebastienelet/agent-measure` ; les évaluations
utilisent `@sebastienelet/agent-experiments`.

Le 1er janvier 2027, l’observation sur macOS arm64 dans [#1101](https://github.com/SebastienElet/dotfiles/issues/1101)
a montré 486 sessions enregistrées depuis le 30 novembre 2026 sans aucun résultat évaluable, une
latence incluant les pauses, une attribution Claude biaisée par Grok Build ([#1048](https://github.com/SebastienElet/dotfiles/issues/1048))
et aucun consommateur automatique identifié. Les évaluations ciblées fonctionnent sans les hooks.

## Décision

Retirer le paquet et le manifeste Arnes, ainsi que `@sebastienelet/agent-measure`, sa configuration
dédiée (`home/.config/agent-measure/cursor-plugins.json`) et la collecte automatique par hooks sur
les postes concernés. Archiver le dépôt amont `SebastienElet/agent-measure`.

Confier à Stow les instructions depuis `home/` et les skills génériques directement depuis leur
paquet, selon les ADR-003, ADR-024 et ADR-040. L’export `arnes export` est retiré sans remplaçant.

Conserver uniquement les évaluations ciblées via `@sebastienelet/agent-experiments`. Le plugin
local Cursor reste le point de découverte des instructions communes ; il ne dépend ni d’Arnes ni
d’`agent-measure`. Les exceptions Gitleaks relatives aux anciens chemins Arnes restent nécessaires
au scan de l’historique Git.

## Conséquences

- Aucun diagnostic Arnes ni aucune collecte automatique par hooks `agent-measure` ne fait partie de
  l’installation ou de la CI.
- Les hooks manuels de mesure dans Claude, Codex et Cursor, ainsi que les liens devenus inutiles
  (`~/.local/bin/agent-measure`, `~/.config/agent-measure/cursor-plugins.json`), sont retirés des
  postes concernés en préservant les autres hooks, les réglages non gérés et le plugin local Cursor.
- Les magasins de mesure et les exports existants (`~/.local/state/dotfiles/agent-harness/`) ne
  sont ni supprimés ni reclassés.
- Le dépôt amont `SebastienElet/agent-measure` est archivé en lecture seule.
- Le nettoyage des anciens liens du Mac reste une opération ponctuelle, sans script de migration
  versionné.

## Alternatives écartées

- Conserver le manifeste Arnes pour vérifier les liens : double déclaration sans besoin retenu.
- Conserver `agent-measure` et ses hooks (avec correction de `#1048`) : 486 sessions sans résultat
  évaluable ni consommateur automatique identifié ; les évaluations ciblées suffisent.
- Supprimer automatiquement les données historiques : aucune suppression de données n’est autorisée.
