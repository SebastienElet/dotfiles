.PHONY: install optional update

HERDR_CLEANUP_SOURCE := SebastienElet/herdr-worktree-cleanup
HERDR_CLEANUP_REF := refs/tags/v1.0.4
HERDR_CLEANUP_COMMIT := e451e2559d8b893b3d4e15d52520d8a7611551f4

install:
	@command -v brew >/dev/null 2>&1 || { echo "Homebrew is required. Install it from https://brew.sh." >&2; exit 1; }
	brew bundle --file=Brewfile
	@set -eu; if [ "$$(uname -sm)" = "Darwin arm64" ]; then \
		registry_base=$${XDG_CONFIG_HOME-$$HOME/.config}; \
		registry="$${registry_base:-.}/herdr/plugins.json"; \
		registry_count=0; \
		if [ -e "$$registry" ] || [ -L "$$registry" ]; then \
			test -f "$$registry"; \
			registry_count=$$(jq -ser 'if length == 1 and (.[0] | type == "array") \
				then .[0] | length else error("Invalid Herdr plugin registry") end' "$$registry"); \
		fi; \
		registrations=$$(herdr plugin list --json); \
		plugin=$$(printf '%s\n' "$$registrations" | jq -ce --argjson count "$$registry_count" '\
			.result.plugins | if type != "array" or length != $$count then error("Herdr could not read the plugin registry") end \
			| map(select(.plugin_id == "dotfiles.worktree-cleanup")) \
			| if length == 0 then {} elif length == 1 then .[0] else error("Duplicate Herdr plugin registration") end'); \
		installed_root=$$(printf '%s\n' "$$plugin" | jq -er \
			--arg source "$(HERDR_CLEANUP_SOURCE)" --arg ref "$(HERDR_CLEANUP_REF)" \
			--arg commit "$(HERDR_CLEANUP_COMMIT)" '\
			if . == {} then "" \
			elif .source.kind != "github" or .source.subdir != null or \
				((.source.owner + "/" + .source.repo) | ascii_downcase) != ($$source | ascii_downcase) \
			then error("Review the existing dotfiles.worktree-cleanup registration before replacing it") \
			elif .source.requested_ref != $$ref then "" \
			elif .source.resolved_commit != $$commit then error("The installed tag resolves to an unexpected commit") \
			elif (.warnings // [] | length) != 0 then "" \
			elif (.plugin_root | startswith("/")) then .plugin_root else error("Invalid Herdr plugin path") end'); \
		if [ -z "$$installed_root" ] || [ ! -f "$$installed_root/bin/herdr-worktree-cleanup" ] || \
			[ ! -x "$$installed_root/bin/herdr-worktree-cleanup" ]; then \
			printf '%s\n' "$$plugin" | jq -e '. == {} or .enabled == true' >/dev/null || \
				{ printf '%s\n' 'Enable the Herdr cleanup plugin before reinstalling it.' >&2; exit 1; }; \
			rustup_prefix=$$(brew --prefix rustup); \
			PATH="$$rustup_prefix/bin:$$PATH" herdr plugin install "$(HERDR_CLEANUP_SOURCE)" \
				--ref "$(HERDR_CLEANUP_REF)" --yes; \
		fi; \
	fi
	if [ -f package.json ]; then bun install --frozen-lockfile; fi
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

optional: install
	brew bundle --file=Brewfile.optional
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
