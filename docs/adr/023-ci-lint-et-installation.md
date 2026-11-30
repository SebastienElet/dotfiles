# ADR-023 — CI de lint et smoke minimal macOS

- **Statut** : accepté
- **Date** : 2026-08
- **Révision** : 2026-11-30
- **Issue** : [#257](https://github.com/SebastienElet/dotfiles/issues/257)

## Contexte

Les workflows spécialisés couvrent lint, types, tests et déploiements. Le smoke historique
passait par Make pour compléter les dépendances qui n'avaient pas encore migré vers Moon.

## Décision

Les workflows choisissent les runners, amorcent leurs runtimes et invoquent les tâches Moon.
Leur préparation des outils de contrôle appartient au graphe Moon. Les plateformes existantes
sont conservées : le poste complet est macOS ; les suites portables continuent sur Ubuntu.

Pour chaque pull request et push vers `main`, les workflows sélectionnent les runners macOS
avec les entrées de `repository:macos-ci`, indépendamment des tâches portables affectées.
Cette sélection couvre le README portant la procédure publique, l'installation du poste,
Homebrew, l'amorçage partagé et les chemins propres à macOS ; les suites portables
affectées conservent Ubuntu. Pour ces événements, le workflow d'installation appelle
`tooling:smoke-minimal` sur `macos-26` uniquement si cette sélection est affectée, selon
la décision validée dans [#729](https://github.com/SebastienElet/dotfiles/issues/729).
Cet oracle exerce le point d'entrée public `repository:install` avec l'entrée standard fermée.
Il contrôle le Brewfile, les exécutables observés et le défaut Node hors projet, relève les
artefacts possédés déjà observés par le smoke, puis capture un second passage du même profil.
Le second passage doit retourner zéro, garder stdout et stderr vides, satisfaire les
postconditions et laisser les artefacts relevés identiques.

Le même workflow exécute l'amorçage et le smoke minimal chaque lundi à 05:23 UTC,
ainsi que sur déclenchement manuel, sans sélection par diff. Ce passage rend observables
les ruptures de dépendances externes sans changement Git, selon [#766](https://github.com/SebastienElet/dotfiles/issues/766).
Le rythme hebdomadaire borne les allocations macOS supplémentaires ; le job de sélection
n'est pas alloué pour ces événements. L'intégration upgrade Neovim reste sélectionnée
sur PR et push. Le calendrier GitHub ne s'active qu'après intégration sur la branche par
défaut ; ses retards possibles et sa désactivation après inactivité empêchent de promettre
un délai maximal de détection.

## Conséquences

- Le smoke exerce le profil minimal public sans sélection des installations à partir du diff.
- Les agrégateurs `required` acceptent un skip macOS prévu par la sélection, mais restent en
  échec si la sélection ou un job attendu échoue ou est annulé.
- Sur passage périodique ou manuel, `Smoke required` exige la réussite du profil macOS ;
  l'absence de diff ne permet pas de le sauter.
- Les tests spécialisés continuent d'exercer leurs erreurs et comportements sur leurs runners.
- Le résultat d'un graphe ou d'une validation de syntaxe ne remplace pas le smoke exécuté.
- La preuve reste limitée au runner nommé et aux observations effectuées ; elle ne couvre pas
  les optionnels, l'authentification, le démarrage d'OrbStack ou les écritures internes de Homebrew.

## Alternatives écartées

- Parser Make, les Brewfiles ou Moon pour en recopier le graphe dans un test.
- Installer toutes les applications optionnelles dans le smoke minimal.
- Déduire la réussite du profil d'une vérification manuelle avant push.
