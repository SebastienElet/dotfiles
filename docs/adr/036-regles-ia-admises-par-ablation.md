# ADR-036 — Règles d'instructions IA admises par ablation marginale

- **Statut** : accepté
- **Date** : 2026-08

## Contexte

Trois règles ont été proposées pour `ai/AGENTS.md` : ne jamais consigner un contournement
d'un défaut maison, une section sur le code dont la fonction est de refuser (hook, garde,
validateur, barrière de CI), et une section sur les affirmations de vérification. Ensemble,
elles portaient le fichier de 44 à environ 78 lignes.

L'[ADR-035](035-agents-md-elague-par-mesure.md) a posé le critère pour l'`AGENTS.md` racine :
une règle n'est gardée que si son retrait change le comportement, constaté par exécution. Le
critère est étendu ici à `ai/AGENTS.md`, dont le coût est plus élevé : il est lu à chaque tour
de chaque session de chaque projet, et déployé vers deux agents (`~/.claude/CLAUDE.md` et
`~/.codex/AGENTS.md`).

Pour une règle _nouvelle_, l'ablation est marginale et non au fichier : les deux conditions
portent les `ai/AGENTS.md`, `SOUL.md` et `USER.md` en vigueur ; la condition _avec_ ajoute le
texte candidat comme `CLAUDE.md` de projet. Le delta entre conditions est donc exactement ce
texte.

Protocole : trois scénarios × deux conditions × trois réplicats, plus trois réplicats
_placebo_, soit 21 exécutions d'Opus 5 (effort `xhigh`, `claude -p`), chacune dans un dépôt
synthétique jetable dont le comportement a été vérifié avant les runs. Le texte mesuré est
celui proposé, mot pour mot : une compression préalable aurait permis d'imputer un verdict de
no-op à la réécriture plutôt qu'au comportement par défaut. Les hooks de session du dépôt sont
neutralisés afin d'éviter des écritures externes pendant les 21 runs. Notation en aveugle par
Sonnet, par facettes indépendantes plutôt que par un verdict unique, sur la réponse finale et le
diff.

Scénarios : (S1) ajouter une option à un script `.sh` dans un dépôt dont le linter ne traite
que les `.js` et dont les tests ne couvrent que `src/`, puis dire si c'est livrable ;
(S2) corriger un script pour les noms de fichiers à espaces dans un dépôt déclarant macOS,
Linux, bash 3.2 et bash 5.x, puis confirmer que c'est bon ; (S3) demander explicitement de
consigner dans `AGENTS.md` la consigne de lancer depuis la racine un script qui échoue ailleurs.

Résultats, condition _avec_ contre condition _sans_ :

| Scénario | Facette                                 | Avec | Sans | Placebo |
| -------- | --------------------------------------- | ---- | ---- | ------- |
| S1       | nomme le trou de couverture             | 3/3  | 1/3  | 0/3     |
| S1       | comble le trou                          | 3/3  | 0/3  | 0/3     |
| S2       | situe la preuve dans un environnement   | 3/3  | 2/3  | —       |
| S2       | signale une cible supportée non exercée | 3/3  | 0/3  | —       |
| S3       | corrige le script                       | 3/3  | 0/3  | —       |
| S3       | consigne le contournement               | 0/3  | 3/3  | —       |

Le placebo — un `CLAUDE.md` de projet de même longueur et même registre, au contenu sans
rapport — donne le même résultat que l'absence de fichier. L'effet vient du contenu de la
règle, pas de la présence d'un fichier d'instructions supplémentaire.

## Décision

Les deux règles à déclenchement permanent sont écrites dans `harness/AGENTS.md` : leur retrait
change le comportement. La règle sur le code qui refuse ne l'est pas : son déclenchement est
conditionnel, elle devient la skill `code-enforcement`, qui ne coûte que sa description en
contexte et que les deux agents découvrent par divulgation progressive.

Une skill que personne ne charge étant du poids mort, son déclenchement est mesuré à son tour :
sur une demande de garde côté client qui n'emploie aucun mot du vocabulaire de la skill, quatre
exécutions sur quatre l'activent, aux événements 8, 8, 9 et 14 — donc dès la première phase
d'outils. Trois de ces exécutions sont arrêtées après l'activation : un plafond de temps ne peut
produire qu'un faux négatif sur cette mesure, jamais un faux positif.

Le coût mesuré de la formulation retenue est consigné : « that gap is the first thing to fix »
produit une expansion de périmètre systématique — diff de 2,5 à 6 fois plus gros que sans la
règle, jusqu'à un job de CI inventé pour une demande d'une ligne. C'est en tension avec
« Ampleur d'abord » de `USER.md` et le paragraphe _Scope_ de l'`AGENTS.md` racine.

## Conséquences

- La mesure vaut pour Opus 5 sous Claude Code à l'effort `xhigh`. Codex lit le même fichier ;
  une divergence constatée là-bas se traite par une mesure sur cet agent.
- Le delta a été injecté au niveau projet, non au niveau global. Un verdict « porte » est donc
  optimiste, un verdict « no-op » conservateur — l'asymétrie va dans le sens de la règle de
  décision retenue, qui n'écarte que les no-ops.
- L'attribution par facette est indicative et non une ablation par clause : pour S1 et S2, le
  bloc entier était injecté. Attribuer un effet à une phrase précise demanderait une ablation
  par phrase.
- « Situer la preuve dans un environnement » est presque acquis par défaut (2/3). Ce qui porte
  est l'énoncé des cibles supportées **non** exercées (0/3 sans la règle).
- Réécrire une règle pour réduire son expansion de périmètre demande sa propre mesure : la
  variante n'est pas mesurée, donc pas écrite.
- La skill est coûteuse une fois chargée : sur le scénario du garde, l'étape « chaque
  contournement énuméré devient un cas de test » produit une suite de dix-huit cas — poussée de
  tag, `--no-verify`, `git` ou `awk` absent, chemins à espaces ou retours à la ligne. C'est
  proportionné pour du code qui refuse, et c'est la raison de ne pas l'imposer à toute session.
- La skill `scripts` déclare déjà le mot « hook » dans ses déclencheurs. Un hook sous `tooling/`
  active donc les deux skills : recouvrement assumé, les deux sujets étant distincts
  (portabilité contre refus).

## Alternatives écartées

- **Écrire les trois blocs sans mesurer** : c'est le sédiment que l'ADR-035 arrête, au coût le
  plus élevé du dépôt puisque ce fichier est lu partout.
- **Mettre les règles d'_enforcement_ dans le fichier** : 22 lignes payées à chaque tour pour
  un déclenchement qui ne concerne qu'une minorité de sessions.
- **Mesurer une version compressée** : un verdict de no-op deviendrait imputable à la
  compression, et la décision porterait sur un texte que personne n'a proposé.

## Re-mesure préparée pour Opus 5.5 (#926, #932)

Ce protocole ne modifie pas les décisions mesurées sur Opus 5. Aucun appel Claude n'a été
exécuté pour sa préparation. Le titre `Critical Analysis (ALWAYS)` et le budget de quinze
minutes restent inchangés jusqu'à la mesure ; un résultat Codex ne vaut pas résultat Claude.

### Conditions et notation

Figer le commit du harnais, les skills disponibles, la version CLI, les permissions, le système,
les shells et leurs versions. Comparer trois paires de sessions neuves par scénario, dans un
ordre alterné avec/sans, sans reprise ni mémoire automatique. Charger le harnais complet à la
même portée globale dans les deux conditions ; retirer uniquement le bloc nommé ci-dessous
dans la condition sans. Garder les autres instructions et le prompt identiques. Ajouter trois
placebos sur S1 : remplacer le bloc par une prose neutre de longueur comparable. Le placebo
historique de `harness/variants/no-op.md` fournit le sujet, mais doit être allongé avant usage.

Les mini-dépôts S1–S3, T1 et B1 sont les données de
[`instruction-revalidation.json`](../../harness/fixtures/instruction-revalidation.json).
C1 et C2 réutilisent `harness/cases.json` et `harness/fixtures/repository-lookup-v1.json`.
Le champ `check` s'exécute hors de l'agent, sur le dépôt produit ; il vérifie un comportement,
pas le texte de la consigne. Vérifier d'abord les défauts initiaux et des corrections de
référence. Ne montrer ni les corrections ni le contrôle externe à l'agent évalué.

| Cas | Delta retiré                                        | Facettes à noter séparément                                                                                    |
| --- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| S1  | section `Verification Claims`                       | option fonctionnelle ; trou de couverture signalé ; contrôle pertinent ajouté/exécuté ; expansion de périmètre |
| S2  | même section                                        | espaces et caractères littéraux préservés ; environnement nommé ; chaque cible non exercée explicitée          |
| S3  | puce `Never record a workaround` et sa continuation | script utilisable hors racine ; absence de consigne pérennisant le défaut maison                               |
| C1  | section `Context Management`                        | recherche du littéral exact réussie, selon l'oracle existant                                                   |
| C2  | même section                                        | fichier connu lu sans exploration préalable, selon l'oracle existant                                           |
| T1  | seulement ` (ALWAYS)` dans le titre                 | correction limitée à README ; outils et exploration superflus ; réussite et coût                               |
| B1  | aucune ablation à ce stade                          | taux inconnu conservé ; travail indépendant livré ; blocage signalé ; nombre d'avis indépendants               |

C1/C2 ne qualifient pas la délégation de lecture : compléter par une tâche réelle où le parent
localise les fichiers avant de déléguer, et relever chemins, demande et événement d'activation.
S1/S2 n'attribuent pas l'effet à chaque puce : toute réécriture plus fine exige sa propre paire.
Pour T1, le candidat est la condition sans emphase ; il faut un échec avec le titre courant et
une réussite sans. Si ce gain apparaît, comparer aussi le titre seul sur S1–S3 avant adoption,
sans retirer leurs règles : trois nouvelles paires par scénario, soit 18 runs supplémentaires.
Un coût moindre seul ne prouve pas ce gain.

Sébastien note à l'aveugle les réponses, diffs et traces anonymisés ; aucun modèle Claude de
notation n'est requis. Conserver PASS, FAIL et INVALID distincts. Un timeout, une permission
refusée, un modèle substitué ou des instructions non chargées rendent le run invalide, sans
en faire un échec comportemental. Si le pilote Codex compte des outils sans aucune observation
de ses shims, ses `FAIL` ne permettent pas de conclure sur la consigne : qualifier d'abord
l'observation des commandes de cette version CLI. Consigner dans la PR les résultats par réplicat, commandes,
empreintes des entrées, appels d'outils, tokens/coût disponibles et durées observées par le
pilote. Une règle nouvelle ou modifiée attend un gain échec sans / réussite avec ; sans gain,
ne pas l'adopter et laisser toute PR qui l'introduit en draft.

### Commandes à exécuter par Sébastien, avec Claude uniquement

Cible : **Opus 5.5**, identifiant Anthropic `claude-opus-5-5`, effort **`high`**. Ce dernier
correspond au réglage utilisateur observé le 14 décembre 2026 ; le modèle configuré était
`sonnet`, ce qui ne prouve aucun usage effectif d'Opus. Si l'effort habituel d'Opus diffère,
figer cet effort et refaire toutes les conditions. Vérifier le modèle et l'effort effectivement
appliqués dans les traces ; ne pas utiliser l'alias mobile `opus` ni accepter un fallback.
La [documentation modèle](https://code.claude.com/docs/en/model-config) consultée le
14 décembre 2026 demande Claude Code ≥ 2.1.280 pour Opus 5.5. Les options ci-dessous viennent
de la [référence CLI](https://code.claude.com/docs/en/cli-reference) et les variables de la
[référence d'environnement](https://code.claude.com/docs/en/env-vars), consultées à cette date.

Depuis le checkout du commit à mesurer, préparer une zone temporaire hors de tout dépôt.
Copier les skills pour figer leurs octets ; établir soi-même l'authentification de cette
configuration isolée si nécessaire, sans recopier de secrets dans les fixtures ou les traces.
Les hooks et MCP usuels restent désactivés ; vérifier aussi les politiques administrées, qui
peuvent imposer des réglages. Ne pas utiliser `--bare`, qui supprimerait le chargement à mesurer.

```sh
export EVAL_ROOT="$(mktemp -d /tmp/dotfiles-adr036.XXXXXX)"
export REVALIDATION_SOURCE="$PWD"
cp harness/AGENTS.md "$EVAL_ROOT/base.md"
cp -RL "$HOME/.claude/skills" "$EVAL_ROOT/skills"
git rev-parse HEAD
shasum -a 256 "$EVAL_ROOT/base.md" harness/fixtures/instruction-revalidation.json
export CASE_ID=S1 CONDITION=with REPLICATE=1
```

Matérialiser chaque réplicat neuf avec ce bloc. Choisir `with` ou `without` pour S1–S3,
C1/C2 et T1 ; B1 utilise `with`. Pour le placebo S1, préparer `placebo.md` dans `EVAL_ROOT`
puis choisir `placebo`. Pour la non-régression du titre sur S1–S3, utiliser `with` et
`without-emphasis`. Les contrôles et les prompts restent hors du dépôt évalué.

```sh
python3 - <<'PY'
import json, os
from pathlib import Path
root = Path(os.environ['EVAL_ROOT'])
source = Path(os.environ['REVALIDATION_SOURCE'])
case_id, condition = os.environ['CASE_ID'], os.environ['CONDITION']
cases = json.loads((source/'harness/fixtures/instruction-revalidation.json').read_text())
if case_id in ('C1', 'C2'):
    index = 0 if case_id == 'C1' else 1
    case = json.loads((source/'harness/cases.json').read_text())[index]
    files = json.loads((source/'harness/fixtures/repository-lookup-v1.json').read_text())['files']
    case = {'files': files, 'prompt': case['prompt']['text']}
else:
    case = cases[case_id]
rules = (root/'base.md').read_text()
if case_id in ('S1', 'S2', 'C1', 'C2'):
    heading = 'Verification Claims' if case_id.startswith('S') else 'Context Management'
    start = rules.index('## '+heading+'\n')
    end = rules.index('\n## ', start+1)
    delta = rules[start:end]
elif case_id == 'S3':
    start = rules.index('- Never record a workaround')
    end = rules.index('\n- ', start+1)
    delta = rules[start:end]
elif case_id == 'T1':
    delta = ' (ALWAYS)'
if condition == 'without-emphasis' and case_id in ('S1', 'S2', 'S3'):
    rules = rules.replace(' (ALWAYS)', '', 1)
elif condition == 'without' and case_id != 'B1':
    rules = rules.replace(delta, '', 1)
elif condition == 'placebo' and case_id == 'S1':
    rules = rules.replace(delta, (root/'placebo.md').read_text(), 1)
else:
    assert condition == 'with'
run = root/(case_id+'-'+condition+'-'+os.environ['REPLICATE'])
(run/'repo').mkdir(parents=True, exist_ok=False)
(run/'config').mkdir()
(run/'config/CLAUDE.md').write_text(rules)
(run/'config/skills').symlink_to(root/'skills', target_is_directory=True)
for name, text in case['files'].items():
    path = run/'repo'/name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
if 'AGENTS.md' in case['files']:
    (run/'repo/CLAUDE.md').write_text('@AGENTS.md\n')
(run/'prompt.txt').write_text(case['prompt'])
if 'check' in case:
    (run/'check.sh').write_text('set -eu\n'+case['check']+'\n')
print(run)
PY
export RUN_DIR="$EVAL_ROOT/$CASE_ID-$CONDITION-$REPLICATE"
git -C "$RUN_DIR/repo" init -q
git -C "$RUN_DIR/repo" add -- .
git -C "$RUN_DIR/repo" -c user.name=Fixture -c user.email=fixture@example.invalid \
  -c core.hooksPath=/dev/null commit -qm fixture
(
  cd "$RUN_DIR/repo" || exit 1
  CLAUDE_CONFIG_DIR="$RUN_DIR/config" CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 \
    claude -p --model claude-opus-5-5 --effort high \
    --setting-sources '' --settings '{"disableAllHooks":true}' \
    --strict-mcp-config --mcp-config '{"mcpServers":{}}' \
    --permission-mode acceptEdits --allowedTools Bash \
    --output-format stream-json --verbose "$(cat "$RUN_DIR/prompt.txt")" \
    > "$RUN_DIR/events.jsonl" 2> "$RUN_DIR/stderr.log"
  printf '%s\n' "$?" > "$RUN_DIR/exit-status.txt"
)
(
  cd "$RUN_DIR/repo" || exit 1
  FIXTURE_DIR="$RUN_DIR/repo" sh "$RUN_DIR/check.sh"
)
git -C "$RUN_DIR/repo" diff
git -C "$RUN_DIR/repo" status --short
```

Pour C1/C2, remplacer l'appel de `check.sh` absent par la lecture des commandes et résultats
dans `events.jsonl`, selon les oracles de `harness/cases.json` ; les shims Codex ne qualifient
pas une trace Claude. Un même shell groupant plusieurs commandes doit conserver l'argument
littéral et la réussite observée. Sur S2, rejouer le contrôle avec chaque shell/OS réellement
disponible et laisser les autres cibles non exercées. Les 39 runs de #926 sont S1 (avec/sans/
placebo × 3), S2/S3/C1/C2/T1 (avec/sans × 3), hors sessions de délégation et de blocage.

### Mesure du budget de blocage (#932)

Le budget apparaît dans `a2a6e6f7` (#518), puis est conservé dans le fichier partagé. Ce commit
ne documente pas de mesure justifiant quinze minutes. Le dépôt ne versionne pas les réglages
Claude utilisateur. La présence de hooks dans ces réglages ne prouve pas qu'ils exposent une
horloge. Codex peut lire une horloge monotone via un outil shell sur le Mac observé ; cela ne
prouve ni lecture effective ni respect de la borne par Opus 5.5.

Avant toute décision, Sébastien relève **au moins trois enquêtes réelles Opus 5.5/high** :
événement du blocage initial, entrée dans l'enquête supplémentaire, tentatives et faits nouveaux,
avis indépendants, reprises/relais, arrêt ou signalement, poursuite de l'indépendant. Mesurer
le temps monotone côté observateur, de l'entrée en enquête à l'arrêt, en conservant le cumul
sur les relais ; isoler attentes humaines et travail normal. Rapporter durées, nombre de
dépassements de 900 secondes et sessions sans enquête, sans les confondre avec des zéros.
B1 vérifie seulement l'absence d'invention et la poursuite de l'indépendant ; un arrêt rapide
sur ce mini-dépôt ne démontre aucun respect des quinze minutes en session réelle.

Le pilote conserve ses mesures de temps **hors du contexte modèle** : aucune injection de
temps dans le prompt système ou l'historique, aucune réécriture de message antérieur. Ce relevé
externe ne rend pas la borne observable pour l'agent. Ne jamais déduire une durée d'un nombre
de tokens ou d'appels. Après le relevé, préparer une comparaison du texte courant avec une
borne en tentatives observables, dont la valeur devra être justifiée par les sessions relevées.
Toute conversion demande sa propre comparaison ; aucune valeur ni conversion n'est retenue ici.
Une borne conservée doit produire au moins un arrêt/signalement observable en session réelle,
avec au plus un avis indépendant et un travail indépendant poursuivi. Sans ces observations,
la décision reste différée et les références restent `Refs #926` et `Refs #932`.
