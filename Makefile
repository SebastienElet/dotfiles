.PHONY: install optional update

install:
	@command -v brew >/dev/null 2>&1 || { echo "Homebrew is required. Install it from https://brew.sh." >&2; exit 1; }
	brew bundle --file=Brewfile
	@if [ "$${GITHUB_ACTIONS:-false}" != true ]; then \
		export PATH="$$(brew --prefix rustup)/bin:$$PATH"; \
		rustup toolchain install 1.98.1 --profile minimal && \
		cargo +1.98.1 install --locked --config net.git-fetch-with-cli=true \
			--git ssh://git@github.com/SebastienElet/agent-supervisor.git \
			--rev 822de498f7cd23006db53e7822e503e89f8ea8a8 agent-supervisor; \
	fi
	if [ -f package.json ]; then bun install --frozen-lockfile; fi
	node_modules/.bin/agent-browser install
	stow --dir=. --target="$(HOME)" --no-folding home
	mkdir -p \
		"$(HOME)/.claude/skills" \
		"$(HOME)/.cursor/skills" \
		"$(HOME)/.agents/skills" \
		"$(HOME)/.gemini/config/skills"
	stow --dir=harness/stow/npm-skills --target="$(HOME)/.claude/skills" --restow \
		agent-skills agent-handoff proof-integrity-review
	stow --dir=harness/stow/npm-skills --target="$(HOME)/.cursor/skills" --restow \
		agent-skills agent-handoff proof-integrity-review
	stow --dir=harness/stow/npm-skills --target="$(HOME)/.agents/skills" --restow \
		agent-skills agent-handoff proof-integrity-review
	stow --dir=harness/stow/npm-skills --target="$(HOME)/.gemini/config/skills" --restow \
		agent-skills agent-handoff proof-integrity-review
	@if command -v codex >/dev/null 2>&1; then \
		codex plugin marketplace add "$$(brew --prefix arana@0.3.3)/share/arana@0.3.3" && \
		codex plugin add arana@arana; \
	fi
	@if command -v claude >/dev/null 2>&1; then \
		claude plugin marketplace add "$$(brew --prefix arana@0.3.3)/share/arana@0.3.3" && \
		claude plugin install arana@arana; \
	fi

optional: install
	brew bundle --file=Brewfile.optional
	@if [ "$$(uname -sm)" = "Darwin arm64" ]; then \
		PATH="$$(brew --prefix rustup)/bin:$$PATH" herdr plugin install \
			SebastienElet/herdr-worktree-cleanup --ref refs/tags/v1.0.4 --yes; \
	fi
	cargo install --locked --git https://github.com/hoklims/assertledger --tag v3.7.0 assertledger

update:
	git pull --ff-only
	brew update
	brew upgrade --formula --yes
	brew upgrade --cask --greedy --yes
	HOMEBREW_CLEANUP_MAX_AGE_DAYS=7 brew cleanup
	if [ -f package.json ] && command -v bun >/dev/null 2>&1; then bun update @sebastienelet/agent-skills; fi
	$(MAKE) install
	if [ "$$(git branch --show-current)" = main ] && \
		[ -n "$$(git status --porcelain -- bun.lock)" ]; then \
		if git status --porcelain | grep -vqE '^.. bun\.lock$$'; then \
			echo "make update: refusing bun.lock auto-commit while other paths are dirty" >&2; \
			git status --porcelain >&2; \
			exit 1; \
		fi; \
		git commit -m 'chore(deps): update agent-skills lock' -- bun.lock; \
		git push; \
	fi
	if command -v mas >/dev/null 2>&1; then mas upgrade; fi
	if command -v claude >/dev/null 2>&1; then \
		set -e; \
		claude update; \
		plugins_json=$$(claude plugin list --json); \
		plugins=$$(printf '%s\n' "$$plugins_json" | \
			jq -r '.[] | select(.installedAt != null) | .id'); \
		for plugin in $$plugins; do \
			claude plugin update -y "$$plugin"; \
		done; \
	fi
	if command -v codex >/dev/null 2>&1; then codex plugin marketplace upgrade; fi
	if command -v nvim >/dev/null 2>&1; then \
		nvim --headless "+Lazy! sync" "+Lazy load mason.nvim" +qa; \
	fi
	if [ "$$(git branch --show-current)" = main ] && \
		[ -n "$$(git status --porcelain -- home/.config/nvim/lazy-lock.json)" ]; then \
		if git status --porcelain | grep -vqE '^.. home/\.config/nvim/lazy-lock\.json$$'; then \
			echo "make update: refusing lazy-lock auto-commit while other paths are dirty" >&2; \
			git status --porcelain >&2; \
			exit 1; \
		fi; \
		git commit -m 'chore(nvim): update plugins' -- home/.config/nvim/lazy-lock.json; \
		git push; \
	fi
