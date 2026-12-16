# ADR-037 — Retrait des règles globales de commentaire et de leur inventaire

- **Statut** : accepté
- **Date** : 2026-08
- **Révision** : 2026-12-16 — retrait des consignes non justifiées dans #952
- **Commits** : `3068016`

## Contexte

La règle « Only comment when explaining why, not what » avait été violée
trois fois dans la PR #51. Le hook essayé ensuite a été retiré dans #59 :
il ne détectait qu'une des trois violations et un refus de tout commentaire
touchait 42 des 67 fichiers suivis, dont 175 commentaires d'une ligne.

Le commit `3068016` a remplacé cette règle par deux consignes globales :
aucun commentaire sauf fait extérieur nommé, puis inventaire des commentaires
ajoutés dans le compte rendu. Son corps indique explicitement que cette
variante a été écrite sans l'ablation demandée par l'ADR-036.

L'inventaire de [#952](https://github.com/SebastienElet/dotfiles/issues/952)
ne retrouve ni mécanisme appliquant ces deux consignes ni gain mesuré pour
leur formulation courante. L'ancien hook retiré n'est pas un mécanisme actif.

## Décision

Les deux consignes sont retirées de `harness/AGENTS.md`. Aucun hook ni texte
de remplacement n'est ajouté. Le retrait applique le choix explicite de
#952 entre ablation et suppression ; il ne constitue pas un résultat de
non-efficacité.

## Conséquences

- Le fichier global n'impose plus l'absence de commentaires ni leur inventaire
  dans le compte rendu.
- Les règles locales de chaque projet conservent leur portée.
- Une future formulation relève de l'admission par ablation de l'ADR-036.

## Alternatives écartées

- Conserver les deux consignes sur la seule hypothèse qu'elles portent :
  aucun gain attribuable ne justifie leur coût permanent.
- Réintroduire le hook retiré dans #59 : cette issue ne réouvre pas ce choix.
