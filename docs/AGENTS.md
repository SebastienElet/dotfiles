# Docs Agent Instructions

Scoped to `docs/`. The repository-wide rules in the root `AGENTS.md` still apply; this file only
narrows the documentation language. User-global agent persona rules are in `harness/AGENTS.md`,
not here.

## Language

- **Documents under `docs/` are written in French**, by explicit exception to the
  English-documentation rule that governs the rest of the repository. They contain the retained
  operational guides and architecture decisions for a French-speaking author.
- The exception covers prose only. Identifiers, commands, file paths, API names, commit hashes and
  quoted commit bodies stay verbatim.
- Do not translate an existing document to satisfy this rule.
- This file and any other agent-instruction file stay in English, being an interface rather than
  reasoning.

## Architecture Decisions

- `adr/` holds the architecture decision records; see `adr/README.md` for the index, the MADR format
  and the scope rule (only decisions still in force are recorded).
