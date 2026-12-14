.PHONY: install optional update

HERDR_CLEANUP_SOURCE := SebastienElet/herdr-worktree-cleanup
HERDR_CLEANUP_REF := refs/tags/v1.0.4
HERDR_CLEANUP_COMMIT := e451e2559d8b893b3d4e15d52520d8a7611551f4

install: export HERDR_CLEANUP_PLAN = $(herdr_cleanup_plan)
install:
	@command -v brew >/dev/null 2>&1 || { echo "Homebrew is required. Install it from https://brew.sh." >&2; exit 1; }
	brew bundle --file=Brewfile
	@$(install_herdr_cleanup)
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

define herdr_cleanup_plan
.result.plugins
| if type != "array" or length != $$registry_count then
    error("Herdr could not read the plugin registry")
  end
| map(select(.plugin_id == "dotfiles.worktree-cleanup"))
| if length == 0 then {enabled: true, root: ""}
  elif length > 1 then error("Duplicate Herdr plugin registration")
  else .[0] | {enabled, root: (
    if .source.kind != "github" or .source.subdir != null or
      ((.source.owner + "/" + .source.repo) | ascii_downcase) != ($$source | ascii_downcase)
    then error("Review the existing dotfiles.worktree-cleanup registration before replacing it")
    elif .source.requested_ref != $$ref then ""
    elif .source.resolved_commit != $$commit then error("The installed tag resolves to an unexpected commit")
    elif (.warnings // [] | length) != 0 then ""
    elif (.plugin_root | startswith("/")) then .plugin_root
    else error("Invalid Herdr plugin path")
    end
  )}
  end
endef

define install_herdr_cleanup
set -eu; \
if [ "$$(uname -sm)" != "Darwin arm64" ]; then exit 0; fi; \
registry_base=$${XDG_CONFIG_HOME-$$HOME/.config}; \
registry="$${registry_base:-.}/herdr/plugins.json"; \
registry_count=0; \
if [ -e "$$registry" ] || [ -L "$$registry" ]; then \
	test -f "$$registry"; \
	registry_count=$$(jq -ser 'if length == 1 and (.[0] | type == "array") \
		then .[0] | length else error("Invalid Herdr plugin registry") end' "$$registry"); \
fi; \
registrations=$$(herdr plugin list --json); \
plan=$$(printf '%s\n' "$$registrations" | jq -ce \
	--argjson registry_count "$$registry_count" --arg source "$(HERDR_CLEANUP_SOURCE)" \
	--arg ref "$(HERDR_CLEANUP_REF)" --arg commit "$(HERDR_CLEANUP_COMMIT)" "$$HERDR_CLEANUP_PLAN"); \
installed_root=$$(printf '%s\n' "$$plan" | jq -er .root); \
if [ -n "$$installed_root" ] && [ -f "$$installed_root/bin/herdr-worktree-cleanup" ] && \
	[ -x "$$installed_root/bin/herdr-worktree-cleanup" ]; then \
	exit 0; \
fi; \
printf '%s\n' "$$plan" | jq -e '.enabled == true' >/dev/null || \
	{ printf '%s\n' 'Enable the Herdr cleanup plugin before reinstalling it.' >&2; exit 1; }; \
rustup_prefix=$$(brew --prefix rustup); \
PATH="$$rustup_prefix/bin:$$PATH" herdr plugin install "$(HERDR_CLEANUP_SOURCE)" \
	--ref "$(HERDR_CLEANUP_REF)" --yes
endef
