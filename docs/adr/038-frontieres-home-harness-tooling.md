# ADR-038 — Frontières `home/`, `harness/` et `tooling/`

- **Statut** : accepté
- **Date** : 2026-08
- **Révision** : 2026-09-16
- **Révision des instructions globales** : 2026-12-04 — source unique et liens Stow (#774)
- **Révision** : 2026-12-07 — réduction de `tooling/` aux deux scripts conservés, décision de Sébastien.
- **Révision** : 2026-12-08 — contrats harnais (taille AGENTS, evals, anti-Moon) dans `check-text.yml`, sans script supplémentaire.

## Contexte

La racine mélangeait les chemins imposés par les outils, les fichiers déployés
sous `$HOME`, les instructions partagées entre agents et les exécutables
locaux. Le prochain fichier n'avait donc pas d'emplacement déterministe.

L'[ADR-003](003-deploiement-par-symlinks.md) impose le mécanisme de déploiement,
pas les chemins sources. Les ADR-024 et ADR-027 nommaient en revanche `ai/` ;
leur décision fonctionnelle reste valable, mais cette localisation est
remplacée ici.

L'[ADR-041](041-frontiere-automatisation-typescript-rust.md) externalise les outils
nécessaires. Deux scripts restent dans ce dépôt pour la génération de la skill
Herdr et le contrôle des sources flottantes.

## Décision

Adopter trois frontières :

1. `home/` contient les artefacts déployés individuellement sous `$HOME` et
   reproduit leur chemin relatif de destination ;
2. `harness/` contient les instructions et capacités partagées entre les
   agents, dont le fichier global unique `AGENTS.md` ;
3. `tooling/` ne conserve que `generate-herdr-skill.ts`, appelé par le `Makefile`,
   et `check-floating-sources.ts`, appelé par `.github/workflows/check-text.yml`.

La révision du 4 décembre 2026 regroupe les anciens `SOUL.md`, `USER.md` et
`visual-presentation.md` dans `harness/AGENTS.md`. La source reste sous
`harness/` ; seuls ses liens de découverte vivent sous `home/` et sont déployés
par Stow, conformément aux ADR-003 et ADR-024 révisées.

Les skills génériques sont consommées depuis leur dépôt Git selon l'ADR-040 ;
leurs sources, tests et ressources appartiennent au dépôt autonome. Les capacités
`proof-integrity-review` et `handoff` sont fournies respectivement par les paquets npm
`@sebastienelet/proof-integrity-review@0.0.1` et `@sebastienelet/agent-handoff@0.0.3`,
acquis par Bun à version exacte ; leurs sources et builds ne sont plus maintenus dans dotfiles.
Les autres outils nécessaires vivent dans leur propre dépôt et s'installent par
le Brewfile ou le Makefile, selon l'ADR-041. Les skills locales restent sous
`harness/skills/` ou `.agents/skills/` selon leur portée.

Les chemins imposés par un outil (`.agents/`, `.claude/`, `.codex/`,
`.cursor/`, `.github/`) et les points d'entrée du dépôt (`AGENTS.md`,
`CLAUDE.md`, `Makefile`, `README.md`, `install.sh`) restent à la racine.

Le déploiement suit l'[ADR-003](003-deploiement-par-symlinks.md) : GNU Stow crée
les liens depuis `home/` et refuse les conflits. Aucun lien de compatibilité
n'est ajouté aux chemins sources.

## Conséquences

- L'emplacement d'un nouvel artefact se déduit de sa destination et de sa
  responsabilité.
- L'arborescence `home/` rend visible la correspondance avec `$HOME` sans
  changer les destinations utilisées par les outils.
- Un déplacement de source impose d'aligner les consommateurs versionnés, puis
  de reconstruire explicitement les destinations concernées avant le déploiement
  voulu.
- Les chemins de découverte imposés restent des exceptions visibles à la
  racine plutôt que des copies sous `harness/`.
- Les outils externalisés évoluent et sont vérifiés dans leurs propres dépôts.
- Les deux scripts conservés s'exécutent avec Bun et Zod, sans chaîne locale
  de lint, formatage ou vérification des types TypeScript.
- **Révision 2026-12-08** : le plafond `harness/AGENTS.md`, `validate-evals` /
  `validate-evidence` et un `git grep` anti-Moon tournent dans
  `check-text.yml` ; aucun troisième script sous `tooling/`.

## Alternatives écartées

- yadm, chezmoi ou Nix : ajout d'un autre moteur aux déploiements portés par Stow.
- Répertoires `hosts/`, `profiles/`, `platforms/` ou `modules/` : catégories
  sans besoin actuel.
- Conservation de liens vers les anciens chemins : masque les consommateurs
  oubliés et pérennise deux sources possibles.
- Modularisation du `Makefile` : indépendante du problème de placement.
- Maintenir les outils et leurs tests dans `tooling/` : alourdit le dépôt de
  configuration et leur distribution.
- Ajouter `check-stale-patterns.ts` : un script de plus alors que `git grep` dans
  le workflow existant suffit (refus Sébastien, 2026-12-08).
