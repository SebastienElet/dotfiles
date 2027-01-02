.PHONY: install optional update

install:
	@command -v brew >/dev/null 2>&1 || { echo "Homebrew is required. Install it from https://brew.sh." >&2; exit 1; }
	brew bundle --file=Brewfile
	bun install --frozen-lockfile
	node_modules/.bin/agent-browser install
	stow --dir=. --target="$(HOME)" --no-folding --ignore='^\.config/herdr-app/mods(/|$$)' home
	mkdir -p "$(HOME)/.config/herdr-app/mods"
	stow --dir=home/.config/herdr-app --target="$(HOME)/.config/herdr-app/mods" --restow --ignore='(^|/)(gpui-kit\.d\.ts|jsconfig\.json)$$' mods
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

update:
	git pull --ff-only
	brew update
	brew upgrade --formula --yes
	brew upgrade --cask --greedy --yes
	HOMEBREW_CLEANUP_MAX_AGE_DAYS=7 brew cleanup
	if [ -f package.json ] && command -v bun >/dev/null 2>&1; then bun update @sebastienelet/agent-skills archify-upstream design-taste-frontend impeccable --ignore-scripts; fi
	$(MAKE) install
	set -e; \
	branch=$$(git branch --show-current); \
	lock_status=$$(git status --porcelain -- bun.lock); \
	if [ "$$branch" = main ] && [ -n "$$lock_status" ]; then \
		other=$$(git status --porcelain -- ':!bun.lock'); \
		if [ -n "$$other" ]; then \
			echo "make update: refusing bun.lock auto-commit while other paths are dirty" >&2; \
			git status --porcelain >&2; \
			exit 1; \
		fi; \
		git commit -m 'chore(deps): update skills lock' -- bun.lock && git push; \
	fi
	if command -v mas >/dev/null 2>&1; then \
		set -e; \
		outdated_json=$$(mas outdated --json); \
		upgradable_ids=$$(printf '%s\n' "$$outdated_json" | \
			jq -r 'select(.receiptIsVPPLicensed != true) | .adamID'); \
		if [ -n "$$upgradable_ids" ]; then mas upgrade $$upgradable_ids; fi; \
	fi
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
	set -e; \
	branch=$$(git branch --show-current); \
	lock_status=$$(git status --porcelain -- home/.config/nvim/lazy-lock.json); \
	if [ "$$branch" = main ] && [ -n "$$lock_status" ]; then \
		other=$$(git status --porcelain -- ':!home/.config/nvim/lazy-lock.json'); \
		if [ -n "$$other" ]; then \
			echo "make update: refusing lazy-lock auto-commit while other paths are dirty" >&2; \
			git status --porcelain >&2; \
			exit 1; \
		fi; \
		git commit -m 'chore(nvim): update plugins' -- home/.config/nvim/lazy-lock.json && git push; \
	fi
