# ADR-024 — Instructions IA versionnées dans le dépôt

- **Statut** : accepté
- **Date** : 2026-01
- **Révision** : 2026-12-04 — fichier global unique déployé par Stow (#774)
- **Commits** : `242b577`

## Contexte

Chaque agent stocke ses instructions à son emplacement propre
(`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, règles Cursor). Ces fichiers
répétaient les mêmes attentes, divergeaient à la première modification et
n'étaient pas versionnés.

La décision initiale distribuait plusieurs sources par liens et assemblage
selon les imports reconnus par chaque agent. La révision du 4 décembre 2026
remplace ces projections par un fichier commun, sans changer les instructions
allégées dans #774.

## Décision

Les instructions globales vivent dans `harness/AGENTS.md`. Des liens relatifs
versionnés sous `home/` exposent cette source à Codex, Claude Code, Grok Build,
Antigravity et au plugin local Cursor. Stow déploie ces liens sans générer de
fichier ([ADR-003](003-deploiement-par-symlinks.md)).

Le fichier commence par le frontmatter `description` et `alwaysApply: true`
requis par les [règles de plugin Cursor](https://cursor.com/docs/plugins/building).
Les autres lecteurs consomment les instructions comme du Markdown ; ces
métadonnées ne pilotent pas leur activation. Aucun import n'est nécessaire.
Le contrôle manuel décrit dans le [guide d'évaluations](../evaluations.md) porte
uniquement sur la taille du fichier commun, limitée à
24 000 octets pour éviter la troncature par fichier d'Antigravity. Il ne garantit
pas le budget total d'une session comprenant des instructions de projet.

## Conséquences

- Les instructions sont versionnées, relues et révocables comme du code.
- Une modification profite à tous les agents simultanément.
- Chaque nouvel agent ajoute son lien de découverte dans l'arbre Stow `home/`.
- Les anciens fichiers générés ou liens non possédés par Stow doivent être
  retirés explicitement avant le premier déploiement ; Stow refuse les conflits.

## Alternatives écartées

- Instructions par agent : divergence garantie.
- Instructions par projet uniquement : ne couvre pas les attentes transverses.
