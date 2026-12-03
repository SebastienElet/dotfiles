.PHONY: install optional update

install:
	@command -v brew >/dev/null 2>&1 || { echo "Homebrew is required. Install it from https://brew.sh." >&2; exit 1; }
	brew bundle --file=Brewfile
	stow --dir=. --target="$(HOME)" --no-folding home
	if [ -f package.json ]; then bun install --frozen-lockfile; fi
	cargo install --locked --git https://github.com/hoklims/assertledger --tag v3.1.0 assertledger

optional: install
	brew bundle --file=Brewfile.optional

update:
	git pull --ff-only
	brew update
	$(MAKE) install
