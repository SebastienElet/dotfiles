import {
  type BoundedCommandOptions,
  commandFailure,
  runBounded,
} from "./bounded-command.ts";
import {
  cspellFilePatterns,
  skillMarkdownPathspecs,
} from "./skill-markdown-paths.ts";

type SpellingSelection = "file" | "force-checked-file" | "uncovered";

type SpellingCoverage = Readonly<{
  files: readonly string[];
  globs: readonly string[];
  skillMarkdown: readonly string[];
}>;

type CoverageLookup =
  | Readonly<{ coverage: SpellingCoverage; kind: "resolved" }>
  | Readonly<{ kind: "failed"; reason: string }>;

async function skillMarkdownFiles(
  options: BoundedCommandOptions,
): Promise<
  | Readonly<{ kind: "listed"; paths: readonly string[] }>
  | Readonly<{ kind: "failed"; reason: string }>
> {
  const outcome = await runBounded(
    "git",
    [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...skillMarkdownPathspecs,
    ],
    options,
  );
  if (outcome.kind === "failed") {
    return outcome;
  }
  return outcome.status === 0
    ? {
        kind: "listed",
        paths: outcome.stdout.split("\0").filter((path) => path !== ""),
      }
    : {
        kind: "failed",
        reason: commandFailure("git ls-files", outcome.status, outcome.stderr),
      };
}

async function readSpellingCoverage(
  options: BoundedCommandOptions,
): Promise<CoverageLookup> {
  const skills = await skillMarkdownFiles(options);
  if (skills.kind === "failed") {
    return skills;
  }
  return {
    coverage: {
      files: [],
      globs: cspellFilePatterns,
      skillMarkdown: skills.paths,
    },
    kind: "resolved",
  };
}

function spellingSelection(
  coverage: SpellingCoverage,
  relativePath: string,
): SpellingSelection {
  if (
    coverage.files.includes(relativePath) ||
    coverage.globs.some((pattern) => new Bun.Glob(pattern).match(relativePath))
  ) {
    return "file";
  }
  return coverage.skillMarkdown.includes(relativePath)
    ? "force-checked-file"
    : "uncovered";
}

export { readSpellingCoverage, spellingSelection };
export type { CoverageLookup, SpellingSelection };
