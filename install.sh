#!/usr/bin/env bash

if [[ "$(uname -s)" != "Darwin" ]]
then
  echo "This installer supports macOS only; Linux and GitHub Codespaces are unsupported."
  exit 1
fi

show_apple_tools_recovery()
{
  echo "Install Apple's Command Line Tools and complete the system dialog:"
  echo "xcode-select --install"
  echo "If no dialog opens or installation fails, check your macOS version:"
  echo "sw_vers -productVersion"
  echo "Sign in with an Apple Account and download Command Line Tools for Xcode compatible with your macOS version:"
  echo "https://developer.apple.com/download/all/?q=command%20line%20tools"
  echo "Open the downloaded .dmg and run its .pkg installer."
  echo "Before continuing, both commands must succeed:"
  echo "xcode-select --print-path"
  echo "git --version"
  echo "Then follow the clone-first installation instructions:"
  echo "https://github.com/SebastienElet/dotfiles#install"
}

if ! xcode-select --print-path >/dev/null
then
  echo "Apple Command Line Tools are required." >&2
  show_apple_tools_recovery >&2
  exit 1
fi

git_path="$(command -v git)"
if [[ "$git_path" == "" ]] || ! git --version >/dev/null
then
  echo "Git is required but unavailable." >&2
  show_apple_tools_recovery >&2
  exit 1
fi

set -e

cd "$HOME"
git clone --depth 1 https://github.com/SebastienElet/dotfiles.git .dotfiles
cd .dotfiles
./tooling/install-moon
"$HOME/.moon/bin/moon" exec --quiet repository:install
