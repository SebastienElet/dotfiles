.PHONY: install optional update

install:
	@command -v brew >/dev/null 2>&1 || { echo "Homebrew is required. Install it from https://brew.sh." >&2; exit 1; }
	brew bundle --file=Brewfile
	if [ -f package.json ]; then bun install --frozen-lockfile; fi
	node_modules/.bin/agent-browser install
	stow --dir=. --target="$(HOME)" --no-folding home
	mkdir -p \
		"$(HOME)/.claude/skills" \
		"$(HOME)/.cursor/skills" \
		"$(HOME)/.agents/skills" \
		"$(HOME)/.gemini/skills" \
		"$(HOME)/.gemini/config/skills"
	stow --dir=harness/stow/npm-skills --target="$(HOME)/.claude/skills" --restow \
		agent-skills agent-handoff proof-integrity-review
	stow --dir=harness/stow/npm-skills --target="$(HOME)/.cursor/skills" --restow \
		agent-skills agent-handoff proof-integrity-review
	stow --dir=harness/stow/npm-skills --target="$(HOME)/.agents/skills" --restow \
		agent-skills agent-handoff proof-integrity-review
	stow --dir=harness/stow/npm-skills --target="$(HOME)/.gemini/skills" --restow \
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
	if [ -L "$(HOME)/.local/bin/agent-supervisor" ]; then \
		set -e; \
		target=$$(readlink "$(HOME)/.local/bin/agent-supervisor"); \
		case "$$target" in \
			/*) ;; \
			*) target="$(HOME)/.local/bin/$$target" ;; \
		esac; \
		case "$$target" in \
			*/target/release/agent-supervisor) repo=$${target%/target/release/agent-supervisor} ;; \
			*) echo "make update: unexpected agent-supervisor symlink target: $$target" >&2; exit 1 ;; \
		esac; \
		if [ ! -e "$$repo/.git" ] || [ ! -f "$$repo/Cargo.toml" ]; then \
			echo "make update: agent-supervisor checkout not found: $$repo" >&2; \
			exit 1; \
		fi; \
		branch=$$(git -C "$$repo" branch --show-current); \
		if [ "$$branch" != main ]; then \
			echo "make update: refusing to update agent-supervisor outside main branch ($$branch)" >&2; \
			exit 1; \
		fi; \
		if [ -n "$$(git -C "$$repo" status --porcelain)" ]; then \
			echo "make update: refusing to rebuild agent-supervisor with dirty checkout in $$repo" >&2; \
			git -C "$$repo" status --porcelain >&2; \
			exit 1; \
		fi; \
		git -C "$$repo" pull --ff-only; \
		rustup_bin="$$(brew --prefix rustup)/bin"; \
		(cd "$$repo" && PATH="$$rustup_bin:$$PATH" cargo build --release --locked); \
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
