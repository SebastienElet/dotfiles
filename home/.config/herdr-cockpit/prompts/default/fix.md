Corrigez la pull request #{{pr.number}} du dépôt {{repo}} sur la branche {{branch}} (commit courant `{{pr.head_sha}}`).

- Titre : {{pr.title}}
- Lien : {{pr.url}}
- Statut / motifs signalés : {{ci.failing_checks}}

Marche à suivre :

1. **Conflits de merge** : si la PR est en conflit avec sa branche cible, récupérez `origin/<base>`, effectuez un rebase de `{{branch}}` dessus, résolvez proprement les conflits puis poussez avec `git push --force-with-lease`.
2. **Commentaires de review non résolus** : consultez tous les commentaires et threads non résolus (humains ou Codex), appliquez les corrections fondées et répondez directement aux remarques non fondées avec les faits vérifiés.
3. **Checks CI et validations locales** : diagnostiquez les checks en échec, corrigez la cause racine et exécutez les validations locales du dépôt avant de pousser sur la branche de la PR.
4. **Clôture** : vérifiez que la CI est relancée sur le nouveau commit poussé, puis écrivez le résultat JSON dans `{{result_path}}`.
