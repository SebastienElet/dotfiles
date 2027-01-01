# ADR-029 — Skills tierces refusées par défaut

- **Statut** : accepté
- **Date** : 2026-05
- **Révision** : 2026-12-14 — exception Taste pour le travail front de Sébastien (#923).
- **Révision** : 2026-12-15 — exception agent-browser pour l'automatisation de navigateur (#943).
- **Révision** : 2027-01-01 — exception Impeccable (`skill-v4.13.22`) et mise à jour Taste en v2.6.0 (#1122).
- **Révision** : 2027-01-01 — `dotfiles` comme source unique de `design-taste-frontend` et mise à jour automatisée selon l'ADR-008 (#1123).
- **Commits** : `e43f299`, `265f17e`, `39530c3`, `1ecef61`

## Contexte

Début 2026, une vingtaine de cibles installaient des skills tierces
(typescript, supabase, shadcn, next, turborepo, prisma, bash-pro, caveman,
rtk…). Chacune occupe du contexte à chaque session, se périme au rythme d'un
tiers et recouvre partiellement les autres.

## Décision

N'installer par défaut que les skills maintenues dans ce dépôt, avec l'exception
de `handoff` externalisée dans #550 et consommée depuis son paquet publié à
version exacte par Bun (voir l'[ADR-040](040-skills-user-dans-harness.md)). Les paquets de
skills tierces ont été retirés par vagues successives, jusqu'à caveman et rtk
en 2026-08. Une skill tierce doit justifier sa place, comme toute dépendance.

`design-taste-frontend` constitue une autre exception explicite : Sébastien utilise
cette skill pour le travail front. Elle provient de `Leonxlnx/taste-skill` et est déclarée
uniquement dans `dotfiles/package.json` sur un commit exact verrouillé dans `bun.lock`
(mis à jour via le workflow à cooldown de trois jours de l'[ADR-008](008-lockfile-plugins-versionne.md)).
Ses cinq projections user sont conservées selon l'[ADR-040](040-skills-user-dans-harness.md).

`impeccable` constitue une exception explicite pour la conception, la critique, l'audit
et la finition d'interfaces front-end demandée dans
[#1122](https://github.com/SebastienElet/dotfiles/issues/1122). Elle provient de
`pbakaus/impeccable` et est déclarée dans `package.json` via l'archive exacte du tag
stable `skill-v4.13.22` (commit `0e1a11e3f501388468b5d9949534f95a45dbb554`), verrouillée
par empreinte dans `bun.lock`, sans invoquer `npx impeccable install`, `impeccable update`
ni activer de hooks. Stow projette uniquement la skill unifiée `impeccable` depuis les
cinq répertoires préconstruits par agent vers les cinq répertoires user selon
l'[ADR-040](040-skills-user-dans-harness.md), sans sous-commandes épinglées séparées.
Aucune instruction n'est ajoutée à `harness/AGENTS.md` sans mesure selon
l'[ADR-036](036-regles-ia-admises-par-ablation.md).

`agent-browser` est une exception pour l'automatisation de navigateur demandée dans
[#943](https://github.com/SebastienElet/dotfiles/issues/943). Bun acquiert la CLI à
version exacte depuis `package.json` et `bun.lock`. Stow projette directement sa
skill amont `skills/agent-browser` vers les quatre agents, sans copie ni deuxième
installateur de skills. Ce point d'entrée charge `agent-browser skills get core`,
dont les instructions correspondent à la CLI installée. Aucune instruction n'est
ajoutée à `harness/AGENTS.md` sans mesure selon l'[ADR-036](036-regles-ia-admises-par-ablation.md).
Le parcours de lecture web générique reste celui de l'[ADR-031](031-lecture-web-agent-reach.md) ;
cette exception n'en fait pas un recours navigateur.

## Conséquences

- Contexte d'agent plus léger et déclenchements plus prévisibles.
- Hors exception justifiée, le savoir-faire d'un domaine doit être réécrit localement quand il est
  nécessaire.
- Décision cohérente avec la vigilance sur les dépendances inscrite dans
  `USER.md`.
- Les deux retraits les mieux documentés font l'objet d'une ADR propre :
  [ADR-033](033-pas-de-rtk.md) et [ADR-034](034-pas-de-caveman.md).

## Alternatives écartées

- Installer largement et laisser l'agent trier : coût de contexte permanent,
  déclenchements parasites.
