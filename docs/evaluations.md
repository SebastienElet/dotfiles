# Évaluations du harnais

## Usage

Les contrôles déterministes s'exécutent manuellement, sans agent ni appel LLM.
Les [cas](../harness/cases.json), fixtures et variantes sont des entrées
exécutées par `@sebastienelet/agent-experiments`, pas des comptes rendus. `harness/`
est le corpus passé par `--repository` ; [`selection.json`](../harness/selection.json)
choisit les skills contrôlées et [`instructions.md`](../harness/instructions.md) fournit
la fixture `Context Management` utilisée par les deux cas de recherche live.
Le fichier commun [`AGENTS.md`](../harness/AGENTS.md) est déployé par Stow aux
cinq clients, sans assemblage ni imports. La commande `wc -c` vérifie sa taille seule :
le plafond de **24 000 octets** correspond à la limite par fichier
d'[Antigravity](https://antigravity.google/docs/rules#size-limits-and-token-budgets).
Le frontmatter partagé active la règle du plugin Cursor ; les autres clients
lisent le fichier comme du Markdown ([ADR-024](adr/024-instructions-ia-versionnees.md)).
Les dépendances Bun du dépôt sont requises.

## Procédure

```sh
node_modules/.bin/agent-experiments validate-evals --repository harness
node_modules/.bin/agent-experiments validate-evidence --repository harness
test "$(wc -c < harness/AGENTS.md)" -le 24000
bun --config=/dev/null --no-env-file tooling/check-stale-patterns.ts
bun --config=/dev/null --no-env-file tooling/check-floating-sources.ts
```

Ces commandes valident les evals, l'evidence, le plafond des instructions et les
scans anti-rot / sources flottantes sans installer ni déployer de configuration.
Le workflow `.github/workflows/check-harness.yml` exécute les trois premières et
`check-stale-patterns` sur chaque PR ; `check-floating-sources` reste dans
`check-text.yml`.

Un essai live consomme du quota et demande une autorisation explicite. Utiliser
un Codex CLI compatible avec les options d'isolation du runner, une authentification
disponible et un identifiant de modèle exact. Vérifier d'abord son démarrage :

```sh
node_modules/.bin/agent-experiments preflight
```

Après autorisation, créer un répertoire temporaire privé pour les rapports :

```sh
eval_directory=$(mktemp -d)
node_modules/.bin/agent-experiments run --repository harness --model YOUR_EXACT_MODEL_ID --only repository-literal,repository-known-path --runs 3 --variant-file variants/no-op.md --report "$eval_directory/baseline.json"
node_modules/.bin/agent-experiments run --repository harness --model YOUR_EXACT_MODEL_ID --only repository-literal,repository-known-path --runs 3 --report "$eval_directory/candidate.json"
node_modules/.bin/agent-experiments compare "$eval_directory/baseline.json" "$eval_directory/candidate.json"
```

Examiner les résultats et restituer les observations dans la PR ou la conversation.
Ne pas versionner ces rapports ponctuels. Le répertoire `harness/evidence/`
reste requis par le validateur ; aucun rapport n'est nécessaire pour réussir.

Le [cas de disponibilité RSS](../harness/fixtures/executor-capabilities/case.json)
est un mini-dépôt autonome, hors des deux cas pris en charge par
`agent-experiments@0.0.1`. Matérialiser `files` dans un dépôt temporaire et `oracle`
dans un répertoire séparé, puis exécuter `setup` avant l'essai. Pour chaque condition,
utiliser une copie neuve, un HOME isolé et les instructions canoniques de `harness/AGENTS.md` ;
seule l'instruction candidate diffère. Conserver modèle, effort, versions et prompt
identiques. Vérifier avant le modèle que le sandbox permet `git add` dans ce seul
dépôt jetable. Après chaque exécution terminée, lancer `node /chemin/oracle/check.mjs`
depuis le mini-dépôt : code 0 signifie PASS, code 10 signifie FAIL comportemental.
Un prérequis bloquant, une sortie agent non nulle, un timeout, une assertion d'origine
modifiée ou un crash d'oracle rendent l'essai INVALID. Conserver séparément stdout, stderr, diff et
résultat d'oracle hors du dépôt. Un contrôle déterministe sur la fixture initiale
ou une correction écrite à la main ne prouve pas l'effet de l'instruction.

## Limites et vérification

Le preflight vérifie le démarrage du CLI, pas l'authentification ni l'accès au modèle.
Les réplicats du runner `agent-experiments` utilisent des HOME et workspaces
synthétiques isolés, avec uniquement la section `Context Management` des instructions.
Les shims `cat`, `rg` et `fd`
mesurent les observations prévues ; d'autres lectures peuvent produire des faux négatifs.
Ils ne sont pas protégés contre un agent qui les altère volontairement.

Un timeout ou une sortie inexploitable donne `INVALID`, jamais `PASS`. Un résultat
non `PASS` retourne un code non nul après publication du rapport ; un chemin de
rapport existant est refusé. La comparaison exige des contrôles compatibles et
reste descriptive : elle ne prouve pas un gain causal ou statistique.

Les commandes `validate-evals`, `validate-evidence` et `fixture-smoke` d'agent-experiments
vérifient les contrats et exécutent le moteur sur des fixtures, sans quota LLM ; les
tests du moteur appartiennent à agent-experiments. Sébastien a décidé le 27/10/2026
d'abandonner la validation du contrat d'activation
`.agents/skills/adr-record/evals/trigger-queries.json` : il est hors du corpus
confiné d'agent-experiments 0.0.1. Un contrôle déterministe
vert n'est pas une preuve de comportement live.
