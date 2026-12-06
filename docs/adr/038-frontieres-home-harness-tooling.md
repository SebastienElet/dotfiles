# ADR-038 — Frontières `home/`, `harness/` et `tooling/`

- **Statut** : accepté
- **Date** : 2026-08
- **Révision** : 2026-09-16
- **Révision des instructions globales** : 2026-12-04 — source unique et liens Stow (#774)

## Contexte

La racine mélangeait les chemins imposés par les outils, les fichiers déployés
sous `$HOME`, les instructions partagées entre agents et les exécutables
locaux. Le prochain fichier n'avait donc pas d'emplacement déterministe.

L'[ADR-003](003-deploiement-par-symlinks.md) impose le mécanisme de déploiement,
pas les chemins sources. Les ADR-024 et ADR-027 nommaient en revanche `ai/` ;
leur décision fonctionnelle reste valable, mais cette localisation est
remplacée ici.

Un skill peut dépendre d'un outil compilé qui lui est propre. Séparer cet outil
du skill impose de retrouver et de distribuer deux composants pour réutiliser
la même capacité dans un autre harnais.

## Décision

Adopter trois frontières :

1. `home/` contient les artefacts déployés individuellement sous `$HOME` et
   reproduit leur chemin relatif de destination ;
2. `harness/` contient les instructions et capacités partagées entre les
   agents, dont le fichier global unique `AGENTS.md` ;
3. `tooling/` contient les applications et exécutables locaux maintenus qui
   sont autonomes ou partagés entre plusieurs capacités. Les
   exécutables placés directement sous ce répertoire sont sans extension et
   nommés en kebab-case.

La révision du 4 décembre 2026 regroupe les anciens `SOUL.md`, `USER.md` et
`visual-presentation.md` dans `harness/AGENTS.md`. La source reste sous
`harness/` ; seuls ses liens de découverte vivent sous `home/` et sont déployés
par Stow, conformément aux ADR-003 et ADR-024 révisées. Elle remplace le
déploiement Moon décrit historiquement ci-dessous pour ces instructions.

Les skills génériques sont consommées depuis leur dépôt Git selon l'ADR-040 ;
leurs sources, tests et ressources appartiennent au dépôt autonome. Les capacités
`proof-integrity-review` et `handoff` sont fournies respectivement par les paquets npm
`@sebastienelet/proof-integrity-review@0.0.1` et `@sebastienelet/agent-handoff@0.0.3`,
acquis par Bun à version exacte ; leurs sources et builds ne sont plus maintenus dans dotfiles.
Les outils propres à un skill encore maintenu ici résident dans son répertoire
canonique, sous `harness/skills/` ou `.agents/skills/` selon sa portée. Cette règle comprend les
sources, les manifestes de compilation, les fichiers de verrouillage, les tests
et les binaires associés. Le choix du langage suit l'ADR-041.

Le skill documente comment construire ou obtenir son exécutable, les plateformes
prises en charge et les dépendances nécessaires. Ses chemins internes sont
résolus depuis son propre emplacement, sans dépendre du chemin du checkout
dotfiles. La présence d'un binaire dans le skill ne le rend pas compatible avec
tous les systèmes et architectures ; son mode de distribution et son éventuel
versionnement dans Git sont des décisions distinctes de son emplacement.

Les chemins imposés par un outil (`.agents/`, `.claude/`, `.codex/`,
`.cursor/`, `.github/`) et les points d'entrée du dépôt (`AGENTS.md`,
`CLAUDE.md`, `moon.yml`, `README.md`, `install.sh`) restent à la racine.

Conformément à l'[ADR-003](003-deploiement-par-symlinks.md), le déploiement par
Moon crée une destination absente, conserve
le lien attendu et refuse une destination divergente. Les configurations
spécifiques conservent les comportements explicités par l’ADR-003. Aucun lien
de compatibilité n’est ajouté aux chemins sources.

Les manifestes Moon de ces répertoires décrivent leurs tâches ; ils ne sont pas
déployés sous `$HOME`. `home/moon.yml` porte les déploiements, `harness/moon.yml`
les capacités des agents, y compris l'intégration des outils embarqués dans les
skills ; les projets de `tooling/` portent les outils et oracles autonomes ou
partagés.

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
- Un outil propre à un skill évolue avec ses instructions et ses tests dans
  le même répertoire ; l'intégration Moon du dépôt ne doit pas être nécessaire
  à son utilisation dans un autre harnais.
- Cette décision n'impose pas de déplacer les outils existants sans besoin
  lié au skill concerné.

## Alternatives écartées

- Stow, yadm, chezmoi ou Nix : ajout d'un autre moteur sans nécessité pour
  les déploiements portés par Moon.
- Répertoires `hosts/`, `profiles/`, `platforms/` ou `modules/` : catégories
  sans besoin actuel.
- Conservation de liens vers les anciens chemins : masque les consommateurs
  oubliés et pérennise deux sources possibles.
- Modularisation du `Makefile` : indépendante du problème de placement.
- Placer tous les exécutables dans `tooling/`, même ceux propres à un seul
  skill : disperse les composants nécessaires à la réutilisation du skill.
