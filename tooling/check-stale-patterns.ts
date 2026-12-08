import { join } from "node:path";
import { statSync } from "node:fs";
import { z } from "zod";

type Rule = Readonly<{ name: string; pattern: Readonly<RegExp> }>;
type Finding = Readonly<{
  path: string;
  number: number;
  text: string;
  rule: string;
}>;

const argumentOffset = 2;
const scannedPath = /^(?:\.agents\/skills\/|AGENTS\.md$|README\.md$|Makefile$|\.github\/|package\.json$|harness\/(?:AGENTS\.md|instructions\.md|skills\/))/u;
const rules: readonly Rule[] = [
  {
    name: "moon run invocation",
    pattern: /\bmoon\s+run\b/u,
  },
  {
    name: "moon cache or config path",
    pattern: /(?:^|[\s`"'(])\.moon(?:\/|["'`)\s]|$)/u,
  },
  {
    name: "moon as install owner",
    pattern:
      /\bMoon(?:'s)?\s+(?:owns|home:|task)|(?:Use|via|through|under)\s+Moon\b|mutex\s+Moon\b/u,
  },
  {
    name: "standalone USER.md or SOUL.md path",
    pattern:
      /(?:^|[\s`"'(])(?:harness\/|ai\/|home\/[^`"'\s]*\/)?(?:USER|SOUL)\.md\b/u,
  },
];

function allowStandaloneSoulUser(path: string, text: string): boolean {
  return (
    path === "harness/AGENTS.md" &&
    /^#\s+(?:SOUL|USER)\.md\b/u.test(text.trimStart())
  );
}

function trackedFiles(root: string): string[] {
  const result = Bun.spawnSync(["git", "-C", root, "ls-files", "-z"], {
    stderr: "inherit",
  });
  if (result.exitCode !== 0) {
    throw new Error("git ls-files failed");
  }
  return result.stdout
    .toString()
    .split("\0")
    .filter((path) => path !== "" && scannedPath.test(path));
}

async function main(): Promise<number> {
  const root = z.string().default(".").parse(Bun.argv[argumentOffset]);
  const paths = trackedFiles(root).filter(
    (path) =>
      statSync(join(root, path), { throwIfNoEntry: false })?.isFile() === true,
  );
  const texts = await Promise.all(
    paths.map((path) => Bun.file(join(root, path)).text()),
  );
  const findings: Finding[] = paths.flatMap((path, position) => {
    const text = texts[position] ?? "";
    if (text.includes("\0")) {
      return [];
    }
    return text.split("\n").flatMap((line, index) => {
      if (allowStandaloneSoulUser(path, line)) {
        return [];
      }
      return rules
        .filter((rule) => rule.pattern.test(line))
        .map((rule) => ({
          path,
          number: index + 1,
          text: line,
          rule: rule.name,
        }));
    });
  });
  for (const finding of findings) {
    process.stderr.write(
      `stale pattern: ${finding.path}:${finding.number}: ${finding.rule}: ${finding.text.trim()}\n`,
    );
  }
  return findings.length === 0 ? 0 : 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(
    `stale patterns: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
