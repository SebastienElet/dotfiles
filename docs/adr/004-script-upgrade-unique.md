# ADR-004 — `make update` comme point d'entrée des mises à jour

- **Statut** : accepté
- **Date** : 2017-09
- **Révision** : 2026-12-03
- **Issue** : [#198](https://github.com/SebastienElet/dotfiles/issues/198)
- **Commits** : `2e9c796`, `6c70ca1`

## Contexte

Le script `upgrade` regroupait les mises à jour de plusieurs gestionnaires.
L'ADR-001 retient désormais Make, Brewfile et Stow pour réduire les couches
d'orchestration du dépôt.

## Décision

`make update` exécute `git pull --ff-only`, `brew update`, puis `make install`
selon l'[ADR-001](001-makefile-installateur.md). Si `nvim` est présent, la cible
lance ensuite `nvim --headless "+Lazy! sync" +qa`. L'alias Fish `upgrade`
appelle `make -C ~/.dotfiles update`.

L'orchestrateur `tooling/upgrade` est retiré. La cible ne recherche plus la
dernière LTS de Node et ne lance plus les mises à jour des paquets globaux
ou des plugins d'agents. Les dépendances npm du dépôt suivent les versions
déclarées et le lockfile.

## Conséquences

- Un échec interrompt la cible ; les étapes déjà exécutées ne sont pas annulées.
- Les mises à jour sont groupées, donc une régression est plus difficile à
  imputer à un composant précis.
- Les mises à jour des plugins d'agents et les changements de version Node
  restent des opérations distinctes.

## Alternatives écartées

- Mise à jour automatique planifiée : perte de contrôle sur le moment où
  l'environnement de travail change.
