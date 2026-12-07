# ADR-043 — Retrait d’Arnes et maintien de la mesure indépendante

- **Statut** : accepté
- **Date** : 2026-09
- **Révision** : 2026-12-06 — décision [#851](https://github.com/SebastienElet/dotfiles/issues/851)

## Contexte

Arnes diagnostiquait la configuration des agents et exportait le harnais. Son manifeste
redécrivait les instructions et les skills déjà matérialisées par les liens du dépôt.
La mesure des hooks a été extraite dans `@sebastienelet/agent-measure` ; les évaluations
utilisent `@sebastienelet/agent-experiments`.

## Décision

Retirer le paquet et le manifeste Arnes. Confier à Stow les instructions depuis `home/` et les
skills génériques directement depuis leur paquet, selon les ADR-003, ADR-024 et ADR-040.
L’export `arnes export` est retiré sans remplaçant.

Conserver `agent-measure` pour les hooks existants et `agent-experiments` pour les évaluations.
Le plugin local Cursor reste le point de découverte des instructions communes ; il ne dépend
pas d’Arnes. Les exceptions Gitleaks relatives aux anciens chemins Arnes restent nécessaires
au scan de l’historique Git.

Les règles de collecte minimale restent applicables à `agent-measure` : identité non sensible,
contexte de comparaison observable et événements compacts, sans prompts, réponses, transcripts,
chemins locaux, identifiants de session ni payloads. Les runs v2 expirent après soixante jours
sans événement ni outcome ; les runs v1 restent préservés sans migration explicite validée.
La maintenance reste opportuniste, au plus quotidienne, verrouillée et observable. Les agrégats
restent séparés par agent et signalent les valeurs indisponibles.

## Conséquences

- Aucun diagnostic Arnes ne fait partie de l’installation ou de la CI.
- Les hooks existants restent installés manuellement ; le retrait d’Arnes ne les modifie pas.
- Les magasins de mesure et les exports existants ne sont pas supprimés par l’installation.
- Un événement terminal ou une réponse finale ne constitue toujours pas un résultat évalué :
  celui-ci exige une déclaration séparée associée à un oracle nommé.
- Le nettoyage des anciens liens du Mac est une commande ponctuelle fournie dans la PR,
  sans script de migration versionné.

## Alternatives écartées

- Conserver le manifeste pour vérifier les liens : double déclaration sans besoin retenu.
- Retirer les outils de mesure et d’évaluation avec Arnes : ils ont des consommateurs distincts.
- Supprimer automatiquement les données historiques : aucune suppression de données n’est autorisée.
