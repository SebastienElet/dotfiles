# Réinstallation macOS

## Usage

Exécuter le parcours public sur un Mac ou une VM jetable fraîchement installé,
avant les Command Line Tools. La cible de ce parcours est **macOS 27.2.1,
build 26B131, ARM64**. Une autre version nécessite son propre résultat ; elle ne
valide pas cette cible.

Terminer l’assistant de configuration avec un compte administrateur local et un
accès Internet. Ne restaurer aucune sauvegarde ni aucun outil de développement.
Un nouveau compte sur un système déjà préparé ne constitue pas un macOS vierge.
L’installation écrit dans le système, `/Applications` et le compte utilisateur :
ne pas exécuter ce parcours sur le poste courant ou depuis un worktree.

## Procédure

Dans Terminal, démarrer une transcription avec les outils fournis par macOS :

```zsh
reinstallation_log="$(mktemp "$HOME/Desktop/dotfiles-reinstallation.XXXXXX")"
printf 'Journal : %s\n' "$reinstallation_log"
/usr/bin/script -q "$reinstallation_log" /bin/zsh -f
```

Exécuter les étapes dans ce shell. Après chaque bloc portant un code de sortie,
s’arrêter si ce code est non nul. Conserver le message d’erreur et marquer les
étapes suivantes « non exécutées ». Après correction, recommencer sur un système
vierge pour qualifier le parcours complet ; une reprise ne prouve que les étapes
rejouées.

### 1. État initial

```zsh
printf '\n[1/6] État initial\n'
date -u '+%Y-%m-%dT%H:%M:%SZ'
sw_vers
uname -m
xcode-select --print-path
/usr/sbin/pkgutil --pkg-info=com.apple.pkg.CLTools_Executables
ls -ld /Library/Developer/CommandLineTools /Applications/Xcode.app \
  /opt/homebrew /usr/local/Homebrew "$HOME/.moon" "$HOME/.dotfiles"
```

Vérifier la version, le build et `arm64`. Les trois dernières commandes doivent
signaler l’absence des outils, du reçu et des répertoires. Si un prérequis est
déjà présent, arrêter : l’état initial ne couvre pas le cas vierge. Ne rien
supprimer pour simuler cet état. `/usr/bin/git` peut être un lanceur système avant
l’installation des outils ; sa seule présence ne suffit pas.

### 2. Command Line Tools

```zsh
printf '\n[2/6] Command Line Tools\n'
xcode-select --install
printf 'Demande Command Line Tools : code=%s\n' "$?"
```

Accepter la boîte de dialogue macOS et attendre la fin de l’installation.
Le succès de la commande indique seulement que la demande a été envoyée.
Vérifier ensuite les outils et relever la version réellement installée :

```zsh
xcode-select --print-path && \
  /usr/bin/git --version && \
  /usr/sbin/pkgutil --pkg-info=com.apple.pkg.CLTools_Executables
printf 'Command Line Tools installés : code=%s\n' "$?"
```

Si le téléchargement échoue ou qu’aucun paquet n’est proposé, conserver le
message du dialogue et arrêter avant le clone. Voir la
[procédure Apple](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools).

### 3. Clone

```zsh
printf '\n[3/6] Clone\n'
cd && \
  git clone --depth 1 https://github.com/SebastienElet/dotfiles.git .dotfiles && \
  cd .dotfiles && \
  git rev-parse HEAD
printf 'Clone : code=%s\n' "$?"
```

Le SHA affiché identifie le candidat exercé. Pour vérifier une PR, récupérer et
sélectionner son SHA exact avant l’étape suivante, puis relever de nouveau
`git rev-parse HEAD`. Une destination existante est un échec ; ne pas l’écraser.

### 4. Amorçage Moon

```zsh
printf '\n[4/6] Amorçage Moon\n'
./tooling/install-moon && "$HOME/.moon/bin/moon" --version
printf 'Amorçage Moon : code=%s\n' "$?"
```

### 5. Profil minimal

```zsh
printf '\n[5/6] Profil minimal\n'
"$HOME/.moon/bin/moon" exec --quiet repository:install
printf 'Profil minimal : code=%s\n' "$?"
```

Répondre aux demandes interactives de l’installateur. En cas d’échec, relever la
tâche Moon et son erreur. Conserver les verrous du candidat : une divergence du
catalogue Homebrew est un résultat d’échec, pas une invitation à les actualiser.

### 6. Premier shell

```zsh
printf '\n[6/6] Premier shell\n'
/opt/homebrew/bin/fish --login
```

Attendre l’invite interactive sans erreur de démarrage, puis saisir dans Fish :

```fish
status is-interactive; and status is-login; and echo SHELL_READY
fish --version
command -s git moon starship node pnpm
cd ~/.dotfiles; and git status --short
exit
```

Attendre `SHELL_READY`, les chemins des cinq commandes et un état Git vide.
Le chemin de `moon` doit être sous `~/.moon/bin`, ceux de `node` et `pnpm` sous
`~/.volta/bin`. Vérifier que l’invite revient après chaque commande. Relever
toute erreur même si Fish reste ouvert. Ce lancement explicite ne change pas le
shell par défaut du compte.

De retour dans zsh, terminer la transcription :

```zsh
printf 'Fish : code=%s\n' "$?"
exit
```

## Limites et vérification

Publier dans la PR le résultat ci-dessous et le journal après inspection des
données personnelles éventuelles ; ne pas les ajouter au dépôt.

| Champ         | Résultat à renseigner                                                           |
| ------------- | ------------------------------------------------------------------------------- |
| Environnement | Mac ou VM, origine de l’installation vierge, date UTC                           |
| Système       | Version macOS, build, architecture observés                                     |
| Candidat      | SHA exact du dépôt                                                              |
| État initial  | Absence des outils et répertoires de l’étape 1                                  |
| Étapes 2 à 5  | Réussite ou échec, code de sortie, versions affichées                           |
| Premier shell | Invite, `SHELL_READY`, chemins, état Git, erreurs éventuelles                   |
| Arrêt         | Première étape en échec, message, étapes non exécutées                          |
| Verdict       | Réussi seulement si les six étapes ont été exercées avec les résultats attendus |

Sans machine vierge disponible, le verdict reste « non exécuté » avec le
prérequis manquant. Les contrôles de format et le smoke CI sur une image GitHub
préparée ne valident pas ce parcours. `tooling:smoke-minimal` exerce séparément
l’installation et son rejeu ; il actualise le verrou Homebrew avant l’installation
et ne remplace donc pas l’étape 5 avec les verrous du candidat.

Ce parcours s’arrête au premier Fish utilisable dans Terminal. Il ne couvre ni le
profil optionnel, ni les connexions aux services, ni le démarrage des applications
graphiques, ni une autre version ou architecture macOS.
