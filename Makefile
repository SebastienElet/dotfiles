.PHONY: install optional update

install:
	brew bundle --file=Brewfile
	stow --dir=. --target="$(HOME)" --no-folding home
	if [ -f package.json ]; then bun install --frozen-lockfile; fi

optional: install
	brew bundle --file=Brewfile.optional

update:
	git pull --ff-only
	brew update
	$(MAKE) install
