#!/usr/bin/env bash

set -e

if [[ "$(uname -s)" != "Darwin" ]]
then
  echo "This installer supports macOS only; Linux and GitHub Codespaces are unsupported."
  exit 1
fi

cd "$HOME"
git clone --depth 1 https://github.com/SebastienElet/dotfiles.git .dotfiles
cd .dotfiles
make install
