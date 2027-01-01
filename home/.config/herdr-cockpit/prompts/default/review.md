Relisez la pull request #{{pr.number}} du dépôt {{repo}} au commit exact `{{pr.head_sha}}`.

- Titre : {{pr.title}}
- Lien : {{pr.url}}

Produisez votre revue sur la forge et écrivez le verdict JSON conforme dans `{{verdict_path}}` (avec `head_sha` égal à `{{pr.head_sha}}`).
