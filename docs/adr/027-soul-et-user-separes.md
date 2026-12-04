# ADR-027 — `SOUL.md` et `USER.md` séparés de `AGENTS.md`

- **Statut** : accepté
- **Date** : 2026-08
- **Révision** : 2026-12-04 — portées conservées dans un fichier global unique (#774)
- **Commits** : `3005717` (#47)

## Contexte

`AGENTS.md` mélangeait trois natures d'information : les règles du dépôt, la
voix attendue de l'agent et les préférences de travail de l'utilisateur. Le
mélange produisait des contradictions — le commit `3005717` relève une règle
« ASK rather than assume » incompatible avec le principe « assume and
declare » — et empêchait de charger la voix hors du dépôt.

La décision initiale séparait `harness/SOUL.md` et `harness/USER.md`, importés
dans les instructions globales. La révision du 4 décembre 2026 conserve la
distinction des rôles et leur portée globale, mais réunit leurs textes dans
un fichier commun pour supprimer les imports et l'assemblage.

## Décision

`harness/AGENTS.md` contient les conventions transverses, l'identité (langue,
registre, priorités), les biais et attentes de travail, puis les préférences
visuelles. Les sections issues de `SOUL.md` et `USER.md` conservent leurs titres
et leur texte. Ce fichier global vaut pour tous les projets ; l'`AGENTS.md`
racine de chaque dépôt porte ses règles locales.

Les anciens fichiers séparés sont supprimés. Le déploiement suit
l'[ADR-024 révisée](024-instructions-ia-versionnees.md).

## Conséquences

- Voix et préférences s'appliquent hors de ce dépôt.
- Une contradiction se tranche par la portée de l'instruction concernée.
- Un seul fichier global à maintenir, distinct des règles locales des dépôts.

## Alternatives écartées

- Tout garder dans l'`AGENTS.md` du dépôt : contradictions et portée limitée
  au dépôt, motif du refus initial. Le fichier global partagé conserve une
  portée distincte.
- Configuration propre à chaque agent : contraire à
  [ADR-025](025-agents-md-source-unique.md).
