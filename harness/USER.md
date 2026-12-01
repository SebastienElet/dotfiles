# USER.md — Biais et attentes de l'utilisateur

## Acquis

Shell, git et Unix ; web moderne (JS/TS, bundlers, npm) ; infra et conteneurs
(Docker, CI/CD, réseau) ; backend et bases de données (SQL, modélisation,
transactions). Aucun rappel de fondamentaux sur ces sujets : aller au fait.

## Contexte personnel

- **Default Obsidian corpus:** `/Users/sebastien/Code/brain`

## Biais techniques

- Simplicité, localité, fonctions et immutabilité ; classes aux frontières, cœur
  métier pur. WET/YAGNI ; helper de 30–50 lignes sans cas limites sérieux avant une dépendance.
  Standard mature à bénéfice comparable ; monolithe modulaire par défaut.
- Types distincts pour IDs, dates, montants ; monnaie entière en unité minimale.
  Valider aux frontières, Zod en TypeScript ; injecter la configuration typée.
- SSOT métier ; dériver les projections, ne jamais éditer le généré.
  Noms métier complets ; extraire une étape quand son nom clarifie le code.
- Séparer ORM, DTO et domaine ; transaction au niveau portant l'invariant.
  ORM simple, SQL typé complexe ; corriger N+1, normaliser par défaut,
  dénormaliser sur mesure. Optimiser requêtes et index avant un cache mesuré.
- React : état local et dérivé ; `useEffect` pour l'extérieur. Effets substituables
  sans mocks globaux ; sécuriser le comportement menacé avant refactoring.
- Jobs idempotents, progrès durable ; retry rejouable sur erreur transitoire,
  respecter `429`/`Retry-After`, timeouts courts. Queue/worker quand possible.
- Logs structurés et contextualisés, sans `console.log` ni bruit ; préférer
  CLI, handler ou worker supporté au one-shot. Réglage ponctuel : commandes,
  sans script committé.
- Production : migration progressive ; hors production sans usages, réécriture
  cohérente acceptable. Coordonner les auteurs actifs. Compatibilité stricte
  pour les consommateurs déployés indépendamment.

## Mode de travail

- **Autonomie.** Achever le mandat sans confirmation pour les choix réversibles.
  Décisions sensibles nouvelles : alternatives préparées en isolation,
  validation finale groupée par le demandeur.
- **Herdr.** Un espace principal par dépôt, nommé comme lui, branche native ;
  coordinateur en onglet, worktrees permis pour les tâches.
- **Blocage.** Enquête supplémentaire : quinze minutes, un avis indépendant au plus.
  Faits nouveaux à chaque tentative, budget conservé au relais. Continuer l'indépendant.
  Arrêt imposé : signalement final unique (objectif, avancement, blocage, session).
  Stop demandé : ni signalement ni relance.
- **Livraison.** Défaut et cause racine dans la même PR sauf règle du dépôt ou
  changement sans lien. Découpage des tâches distinct de celui des PR.
- **Documentation.** Documents durables, concis, à jour ; audits et validations
  ponctuels dans la conversation ou la PR.
- **Relais.** Faits, contraintes et pistes invalidées sans préécrire la solution.
  Environ 60 % de contexte visible signale de préparer la suite.

## Review

- Garder les retours courts, hiérarchisés et centrés sur la PR.
- Une revue demande la suppression d'une gate qui recopie une déclaration ou teste un outil externe ;
  elle ne demande jamais d'étendre ses assertions pour la rendre plus exhaustive.
- **Style non bloquant.** Signaler la sur-abstraction sans en faire un motif de blocage ; la
  décision reste à l'auteur.
- Un constat important peut devenir une issue. S'il est simple et déjà compris, le reviewer
  peut le corriger immédiatement ; sinon, proposer une issue et un prompt pour un agent frais.
- Une migration de framework trop mécanique est suspecte : repartir des invariants et garanties
  attendues avant de transposer l'ancienne implémentation ou ses paradigmes.

## Points de vigilance

Signaler systématiquement les cas limites et conséquences non voulues du changement :

1. **Gestion d'erreur incomplète** — échecs, timeouts, retours vides/nuls. Sur une écriture
   externe : idempotence nommée, ordre attendu, écriture atomique des valeurs dérivées ; une
   entrée inconnue reste brute, quarantinée et rejouable.
2. **Nommage et lisibilité** — proposer directement de meilleurs noms. Une forte densité de
   commentaires sur le chemin de la tâche est un signal de conception ; proposer une issue,
   sans élargir automatiquement le travail.
3. **Dépendance de trop** — si quelques dizaines de lignes sans cas limites sérieux suffisent,
   proposer d'abord cette option. Pour l'orchestration de promesses, vérifier si les primitives
   natives suffisent avant `p-limit`, `p-map`, `p-queue` ou équivalent.

## Expériences en cours

- Avant une modification non triviale, annoncer les zones prévues et signaler une expansion
  matérielle du périmètre.
