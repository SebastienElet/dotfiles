# ADR-004 — `make update` comme point d'entrée des mises à jour

- **Statut** : accepté
- **Date** : 2017-09
- **Révision** : 2027-01-02
- **Issue** : [#198](https://github.com/SebastienElet/dotfiles/issues/198)
- **Commits** : `2e9c796`, `6c70ca1`

## Contexte

Le script `upgrade` regroupait les mises à jour de plusieurs gestionnaires.
L'ADR-001 retient désormais Make, Brewfile et Stow pour réduire les couches
d'orchestration du dépôt.

## Décision

`make update` exécute `git pull --ff-only`, `brew update`, puis
`brew upgrade --formula --yes`, `brew upgrade --cask --greedy --yes` et
`HOMEBREW_CLEANUP_MAX_AGE_DAYS=7 brew cleanup`. Si `package.json` et `bun`
sont présents, `bun update @sebastienelet/agent-skills archify-upstream design-taste-frontend impeccable --ignore-scripts`
rafraîchit ensuite les sources Git des skills, avant `make install` selon
l'[ADR-001](001-makefile-installateur.md).

`make install` régénère la skill herdr si son binaire est présent, puis Stow déploie les
skills user pour `claude`, `cursor` et `codex` selon l’[ADR-040](040-skills-user-dans-harness.md).
Si la branche courante est `main` et que `bun.lock` a changé, la cible
committe ce seul fichier (`chore(deps): update skills lock`) puis le
pousse vers `origin`.

La mise à jour d'un binaire local `agent-supervisor` compilé depuis son dépôt
source ne relève pas de `make update`, afin de préserver la frontière de
l'[ADR-001](001-makefile-installateur.md) et de
l'[ADR-041](041-frontiere-automatisation-typescript-rust.md) : elle est portée
nativement par `agent-supervisor` via l'option `[global.self_update]` dans
`workflows.toml` ([#997](https://github.com/SebastienElet/dotfiles/issues/997)).

La cible lance ensuite, si chaque outil est présent : `mas upgrade` (hors apps
sous licence VPP, dont la mise à jour relève du MDM),
`claude update` puis `claude plugin update -y` pour chaque plugin installé
(hors `@builtin`, sélectionnés via `jq`), `codex plugin marketplace upgrade`,
puis `nvim --headless "+Lazy! sync" "+Lazy load mason.nvim" +qa`.
Le chargement explicite de Mason déclenche `ensure_installed` en mode bloquant
sous headless, sinon `+qa` abortait les installations encore en cours.
L'alias Fish `upgrade` appelle `make -C ~/.dotfiles update`.

L'orchestrateur `tooling/upgrade` est retiré. La cible ne recherche plus la
dernière LTS de Node et ne lance plus les mises à jour des paquets globaux.
Les autres dépendances npm du dépôt suivent les versions déclarées et le lockfile.
Si la branche courante est `main` et que `home/.config/nvim/lazy-lock.json` a
changé après le sync Lazy, la cible committe ce seul fichier
(`chore(nvim): update plugins`) puis le pousse vers `origin`, selon
l'[ADR-008](008-lockfile-plugins-versionne.md).

## Conséquences

- Un échec interrompt la cible ; les étapes déjà exécutées ne sont pas annulées.
- Les mises à jour sont groupées, donc une régression est plus difficile à
  imputer à un composant précis.
- Les changements de version Node restent des opérations distinctes.

## Alternatives écartées

- Mise à jour automatique planifiée de l'environnement complet : perte de
  contrôle sur le moment où l'environnement de travail change (le mécanisme
  optionnel `[global.self_update]` d'`agent-supervisor` reste activé à la
  demande et borné à ce seul binaire local).
- Reconstruction du dépôt local `agent-supervisor` dans `make update` :
  duplique la logique native d'`agent-supervisor` et ajoute de la politique
  Shell dans le point d'entrée `Makefile`.
