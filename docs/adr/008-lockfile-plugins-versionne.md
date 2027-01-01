# ADR-008 — Lockfiles versionnés et Dependabot pour Bun

- **Statut** : accepté
- **Dates** : 2024-10, 2026-08
- **Révision** : 2027-01-01 — workflow hebdomadaire avec cooldown de 3 jours pour les skills tierces hors npm (#1123).
- **Commits** : `bef7198`

## Contexte

Un plugin Neovim suivi sur sa branche par défaut peut casser l'éditeur à la
première mise à jour, sans possibilité de revenir à un état connu. Le reste
des dépendances du dépôt souffre du même problème à une échelle plus lente. Le
projet Bun racine dispose également d'un manifeste et d'un lockfile texte
versionnés, exécutés par une CI qui refuse leur désynchronisation.

## Décision

Committer `home/.config/nvim/lazy-lock.json` : chaque plugin est épinglé à un
commit précis, et les mises à jour produisent un commit dédié
(`chore(nvim): update plugins`) généré par `make update` sur `main`.

Dependabot propose chaque semaine les mises à jour des dépendances directes du
projet Bun racine publiées sur npm, sauf `agent-skills` suivi depuis Git selon l'ADR-040. Les dépendances npm directes restent
éligibles après une fenêtre de refroidissement explicite d'au moins trois jours
suivant la publication d'une version. `semctx` est exclu de cette fenêtre, par
décision utilisateur du 2026-10-13 ; sa mise à jour reste proposée au rythme
hebdomadaire. Les propositions restent des pull requests sans fusion
automatique et déclenchent l'installation gelée et la CI commune aux autres
pull requests.

Dans `dependabot/dependabot-core`, l'écosystème `bun` ignore les URL d'archives
HTTP (`archify-upstream` ou une archive de tag) et écarte les dépendances Git
verrouillées dans `bun.lock` (`design-taste-frontend`). Pour couvrir uniquement
ces skills tierces hors npm issues de releases GitHub stables sans introduire
de script versionné ni d'outil tiers, un workflow GitHub Actions hebdomadaire
(`.github/workflows/update-third-party-skills.yml`, aligné sur lundi 04:00 UTC
et déclenchable par `workflow_dispatch`) interroge l'API des releases stables
publiées depuis au moins trois jours (`published_at`), met à jour les références
exactes dans `package.json` et `bun.lock` via `gh api`, `jq` et `bun install`,
puis ouvre une pull request via `peter-evans/create-pull-request` épinglée par
SHA (sans push direct sur `main` ni fusion automatique). `make update` reste
inchangé et ne met à jour que `@sebastienelet/agent-skills`. Cette décision ne
couvre aucun autre écosystème ni les mises à jour du runtime Bun.

## Conséquences

- Retour arrière immédiat par `git revert` du commit de lockfile.
- L'historique est dominé en volume par ces commits automatiques — plus de
  trois cents sur douze ans — ce qui nuit à sa lisibilité.
- Un poste neuf installe exactement les versions validées sur le poste
  courant.
- Hors `semctx` et la source Git `agent-skills`, une nouvelle version attend au moins trois jours avant de
  devenir éligible à une proposition, ce qui laisse apparaître les
  compromissions détectées rapidement au lieu de suivre immédiatement la
  publication. L'exception `semctx` renonce à ce délai d'observation.
- Le service Dependabot ne devient observable qu'après intégration de sa
  configuration dans la branche par défaut ; une validation YAML locale ne
  prouve ni son exécution ni la production conjointe du manifeste et du
  lockfile.
- De même, l'ouverture de pull request par `.github/workflows/update-third-party-skills.yml`
  dépend de l'autorisation GitHub Actions de création de PR (ou d'un secret
  `THIRD_PARTY_SKILLS_PR_TOKEN` pour déclencher automatiquement la CI `pull_request`
  sur la PR ouverte, car les PR créées avec `GITHUB_TOKEN` ne déclenchent pas les
  workflows `pull_request`).

## Alternatives écartées

- Ne pas versionner le lockfile : aucune reproductibilité, aucun retour
  arrière.
- Mises à jour manuelles plugin par plugin : coût sans bénéfice, puisque le
  lockfile permet déjà l'annulation.
- Renovate pour les dépendances Bun : cette intégration n'est pas retenue ; la
  cible d'installation du CLI local n'en fait pas le gestionnaire de mises à
  jour du dépôt.
- Écosystème Dependabot `gitsubmodule` : supporterait nativement le cooldown de
  trois jours, mais ajouterait `.gitmodules`, clonerait des dépôts complets
  volumineux et suivrait les commits de branche plutôt que les releases stables.
