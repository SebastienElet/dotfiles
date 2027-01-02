# ADR-040 — Sources et projections des skills user

- **Statut** : accepté
- **Date** : 2026-08
- **Révision** : 2026-10-18 — consommation du paquet publié, décisions #546 et #548, lot #549.
- **Révision** : 2026-10-19 — retrait du lanceur d'issues inutilisé et de son compagnon, décision #554.
- **Révision** : 2026-11-05 — consommation du dépôt Git pour les skills génériques.
- **Révision** : 2026-12-07 — retrait du manifeste Arnes et déploiement direct de la collection par Stow (#851).
- **Révision** : 2026-12-07 — déploiement Stow de `handoff` et `proof-integrity-review` depuis leurs paquets.
- **Révision** : 2026-12-08 — projection Antigravity vers `~/.gemini/config/skills`.
- **Révision** : 2026-12-08 — `harness/stow/npm-skills` comme répertoire Stow des paquets npm.
- **Révision** : 2026-12-09 — retrait de la génération de la skill Herdr (#908).
- **Révision** : 2026-12-14 — source Taste clarifiée et exception front selon l'ADR-029 (#923).
- **Révision** : 2026-12-15 — projection de la skill amont agent-browser (#943).
- **Révision** : 2026-12-23 — projection Gemini CLI vers `~/.gemini/skills`.
- **Révision** : 2027-01-01 — retrait de la dépendance TUI `herdr --skill` au profit de `hc --skill` et `herdr-app --skill` (#1046).
- **Révision** : 2027-01-01 — projection de la skill amont `impeccable` (`skill-v4.13.22`) et mise à jour de `design-taste-frontend` en v2.6.0 (#1122).
- **Révision** : 2027-01-02 — suivi `#main` verrouillé dans `bun.lock` et rafraîchi par `make update` pour les skills Git tierces (#1123).

## Contexte

Les skills personnelles installées dans les répertoires utilisateur de Claude,
Cursor, Codex et Antigravity avaient leur source dans `.agents/skills/`. Elles
étaient donc aussi découvertes comme skills projet dans ce dépôt. La
[documentation officielle Codex](https://learn.chatgpt.com/docs/build-skills#where-codex-loads-local-skills)
précise que les emplacements dépôt et utilisateur sont chargés séparément et
que deux skills portant le même nom ne sont pas fusionnées : les deux
occurrences peuvent apparaître. Antigravity lit les skills user dans
[`~/.gemini/config/skills/`](https://antigravity.google/docs/customization-discovery/).

L'ADR-028 reste pertinente pour les skills dont la portée est le dépôt, tandis
que l'ADR-038 place les capacités partagées du harnais sous `harness/`.

## Décision

Séparer les sources par portée :

- les skills génériques proviennent de la branche `main` du dépôt Git `agent-skills`, acquise par
  Bun et verrouillée dans `bun.lock` ; leurs sources restent dans leur dépôt autonome ;
- `proof-integrity-review` et `handoff` proviennent respectivement des paquets npm
  `@sebastienelet/proof-integrity-review@0.0.1` et `@sebastienelet/agent-handoff@0.0.3`,
  acquis par Bun à version exacte et verrouillés dans `bun.lock` ;
- `harness/skills/` reste l'emplacement des skills user locales ; le compagnon
  `herdr-issue-worktree` est retiré avec le lanceur inutilisé selon la décision #554 ;
- `.agents/skills/` contient uniquement les skills propres au dépôt ;
- `harness/stow/npm-skills/` regroupe en paquets Stow (liens vers les `skills/` des paquets Bun)
  `agent-skills`, `agent-handoff` et `proof-integrity-review` ; `make install` fait un
  `--restow` de ces trois paquets vers chaque répertoire user (Claude, Cursor, Agents,
  Gemini CLI, Antigravity) ;
- les sources restent dans les paquets npm ; elles ne restent pas dans `harness/skills/` ;
- seuls les liens vers les sources particulières — `archify`, `herdr`,
  `design-taste-frontend`, `agent-browser` et `impeccable` — restent versionnés sous
  `home/.claude/skills/`, `home/.cursor/skills/`, `home/.agents/skills/`,
  `home/.gemini/skills/` et `home/.gemini/config/skills/` ;
- `skill-manager` est consommé depuis le paquet et installé au niveau user ; aucune skill user
  ne doit aussi exister dans la collection projet ;
- aucun manifeste Arnes ne redécrit ces liens. Les skills projet restent sous `.agents/skills/`.

`make install` acquiert les paquets Bun avant Stow. La génération de
`harness/generated/skills/herdr/SKILL.md` est retirée. Les liens Stow Herdr pointent vers
`harness/skills/herdr/`. À l’usage, cette skill demande à l’agent de lire les instructions
embarquées via `hc --skill` et `herdr-app --skill` dans une session Herdr Core / Herdr App
(`HC_TERMINAL_ID`), correspondant aux versions des binaires installés. L’installation de dotfiles
peut s’exécuter sans Herdr.

`design-taste-frontend` provient de `Leonxlnx/taste-skill` (`#main`), également dépendance de
`@sebastienelet/agent-skills`. Sa déclaration directe et son exception
pour le travail front sont définies par l'[ADR-029](029-pas-de-skills-tierces.md).
Bun l'acquiert, la verrouille dans `bun.lock` et `make update` la rafraîchit ; les cinq liens versionnés pointent vers
`node_modules/design-taste-frontend/skills/taste-skill`, hors du répertoire `skills/` de la collection.

`agent-browser` suit ce déploiement par cinq liens vers
`node_modules/agent-browser/skills/agent-browser`. La skill de découverte et les
instructions servies par `agent-browser skills get core` proviennent du même paquet
que la CLI épinglée ; son exception tierce est définie par l'[ADR-029](029-pas-de-skills-tierces.md).

`impeccable` provient de `pbakaus/impeccable` (`#main`), acquise par Bun, verrouillée dans
`bun.lock` et rafraîchie par `make update`. Cinq liens versionnés sous `home/`
pointent chacun vers le répertoire préconstruit correspondant dans `node_modules/impeccable/`
(`.claude/skills/impeccable`, `.cursor/skills/impeccable`, `.agents/skills/impeccable`,
`.gemini/skills/impeccable` et `.agent/skills/impeccable` pour Antigravity), sans
sous-commandes épinglées séparées ni hooks activés ; son exception tierce est définie
par l'[ADR-029](029-pas-de-skills-tierces.md).

## Conséquences

- Une skill user n'est plus exposée une seconde fois par le checkout dotfiles.
- Le paquet, les compagnons locaux et la collection projet gardent chacun leur index dérivé.
- Ajouter, renommer ou retirer une skill dans la collection `agent-skills` ne demande aucune
  déclaration par skill dans dotfiles. `make update` acquiert le paquet puis relance son déploiement.
  Une skill projet n’est jamais installée globalement.
- Une mise à jour de version de `agent-handoff` ou `proof-integrity-review` dans `package.json`
  et `bun.lock` suffit ; `make install` restow leurs liens user.
- Le déplacement d'une skill entre portées migre simultanément sa source, ses
  projections et ses liens déjà installés.
- Les liens Stow Herdr existants gardent leur point d’entrée sous `home/`. Le fichier généré
  dans les anciens checkouts peut être supprimé après la mise à jour.
- Les anciens liens absolus doivent être retirés explicitement avant le premier déploiement.
  Stow conserve les destinations conflictuelles. Les liens relatifs qu’il crée sont ensuite
  réconciliés par `--restow`.

## Alternatives écartées

- Conserver toutes les sources sous `.agents/skills/` : confond les portées et
  expose deux occurrences des skills déjà installées au niveau user.
- Lier `harness/skills/` en bloc dans le dépôt : recrée une portée projet pour
  toutes les skills personnelles.
- Copier les skills vers chaque agent : introduit plusieurs sources modifiables
  et une synchronisation manuelle.
