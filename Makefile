.PHONY: install optional update

install:
	@command -v brew >/dev/null 2>&1 || { echo "Homebrew is required. Install it from https://brew.sh." >&2; exit 1; }
	brew bundle --file=Brewfile
	stow --dir=. --target="$(HOME)" --no-folding home
	if [ -f package.json ]; then bun install --frozen-lockfile; fi

optional: install
	brew bundle --file=Brewfile.optional
	cargo install --locked --git https://github.com/hoklims/assertledger --tag v3.7.0 assertledger

update:
	git pull --ff-only
	brew update
	$(MAKE) install
	if command -v nvim >/dev/null 2>&1; then nvim --headless "+Lazy! sync" +qa; fi
