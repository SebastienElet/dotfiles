# Agent-Reach

## Usage

Le parcours optionnel cible macOS ARM64 et installe le plugin pour Claude, Codex
et Cursor depuis le paquet épinglé `@sebastienelet/agent-reach-adapter`.
L'installation ne connecte aucun compte. Les références des canaux sont livrées
avec le plugin ; aucune installation globale ne doit partir d'un worktree.

## Procédure

Depuis le checkout canonique, après intégration et `bun install --frozen-lockfile` :

```sh
node_modules/.bin/agent-reach-adapter plan
node_modules/.bin/agent-reach-adapter prepare "$HOME"
node_modules/.bin/agent-reach-adapter doctor
```

`plan` indique la révision amont et les prérequis Python/Node. `prepare` assemble
la marketplace sous `~/.local/share/agent-reach/adapter/0.0.1/marketplace` et
refuse un contenu divergent. `doctor` sonde les exécutables déclarés ; sa réussite
ne prouve ni sessions navigateur ni activation du plugin.

Dans une configuration hôte propre, activer ensuite avec les commandes natives :

```sh
claude plugin marketplace add "$HOME/.local/share/agent-reach/adapter/0.0.1/marketplace"
claude plugin install agent-reach@agent-reach-adapter --scope user
codex plugin marketplace add "$HOME/.local/share/agent-reach/adapter/0.0.1/marketplace"
codex plugin add agent-reach@agent-reach-adapter --json
```

Un ancien plugin
`agent-reach@dotfiles-agent-reach` n'est pas remplacé automatiquement : conserver
sa marketplace pour le retour arrière, puis retirer explicitement cette ancienne
installation avec les commandes natives de l'agent. Ne pas effacer un cache partagé
pour contourner un refus de projection divergente.

Les connexions restent explicites : extension Chrome OpenCLI et session autorisée,
cookies X/Xueqiu saisis dans le prompt masqué du CLI, clés de transcription
configurées séparément. Ne pas transmettre ces secrets dans la conversation.
Pour LinkedIn :

```sh
docker compose --file ~/.config/agent-reach/compose.yaml stop linkedin
docker compose --file ~/.config/agent-reach/compose.yaml run --rm --name agent-reach-linkedin-login --service-ports linkedin --login --login-viewer
docker compose --file ~/.config/agent-reach/compose.yaml up --detach linkedin
```

Le login affiche une URL de viewer ; le profil reste dans le volume Docker nommé
`agent-reach-linkedin-profile`. Le serveur utilise les ports de boucle locale.
Pour l'arrêter :

```sh
docker compose --file ~/.config/agent-reach/compose.yaml stop linkedin
```

MCPorter lit `~/.config/agent-reach/mcporter.json` ; ne pas importer les
configurations privées d'autres agents.

## Limites et vérification

Le paquet fixe le commit amont et les coordonnées directes des outils Python/Node ;
leurs dépendances transitives ne sont pas verrouillées. Une reconstruction de
marketplace après changement de pin reste explicite.

Vérifier l'activation du plugin dans chaque agent. Pour Cursor, la présence des
fichiers ne prouve ni l'autorisation **Allow Local Plugin Imports**, ni la priorité
face à un plugin marketplace homonyme. L'activation ne prouve pas une collecte.

Le Doctor global Agent-Reach peut consulter les cookies Chrome via CDP ; son
invocation exige une autorisation explicite, même pour diagnostiquer un autre canal.
Les tests Bun de packaging utilisent des fixtures ; login et collectes demandent
un poste configuré. Les choix structurants suivent l'[ADR-031](adr/031-lecture-web-agent-reach.md).
