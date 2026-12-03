.PHONY: install optional update

install:
	@command -v brew >/dev/null 2>&1 || { echo "Homebrew is required. Install it from https://brew.sh." >&2; exit 1; }
	brew bundle --file=Brewfile
	stow --dir=. --target="$(HOME)" --no-folding home
	if [ -f package.json ]; then bun install --frozen-lockfile; fi
	@set -e; \
	pin=node_modules/@sebastienelet/agent-skills/skills/assertledger/version.env; \
	[ -f "$$pin" ] || { echo "Missing AssertLedger version pin: $$pin" >&2; exit 1; }; \
	version=$$(sed -nE 's/^ASSERTLEDGER_VERSION=([0-9]+\.[0-9]+\.[0-9]+)$$/\1/p' "$$pin"); \
	[ -n "$$version" ] && [ "$$(cat "$$pin")" = "ASSERTLEDGER_VERSION=$$version" ] || { echo "Malformed AssertLedger version pin: $$pin" >&2; exit 1; }; \
	export CARGO_HOME="$(HOME)/.cargo" RUSTUP_HOME="$(HOME)/.rustup"; \
	rustup_prefix=$$(brew --prefix rustup); \
	export PATH="$$CARGO_HOME/bin:$$rustup_prefix/bin:$$PATH"; \
	rustup install --no-self-update --no-update; \
	if installed=$$(assertledger --version 2>/dev/null) && [ "$$installed" = "assertledger $$version" ]; then \
		echo "AssertLedger $$version is already installed."; \
	else \
		cargo install --git https://github.com/hoklims/assertledger --tag "v$$version" --locked assertledger; \
	fi

optional: install
	brew bundle --file=Brewfile.optional

update:
	git pull --ff-only
	brew update
	$(MAKE) install
