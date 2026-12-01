import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const fixtures: string[] = [];
const command = join(import.meta.dir, "assemble-agent-instructions.ts");
const maximumBudgetBytes = 12_288;
const cursorFrontmatterBytes = 90;
const multibyteCharacterBytes = 2;
const visualPreferenceBytes = 7;

afterEach(() => {
  for (const root of fixtures.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function fixture(): Readonly<{
  source: string;
  destination: string;
  root: string;
}> {
  const root = mkdtempSync(join(tmpdir(), "moon-agent-instructions-"));
  fixtures.push(root);
  const source = join(root, "harness");
  const destination = join(root, ".codex/AGENTS.md");
  mkdirSync(source);
  writeFileSync(
    join(source, "AGENTS.md"),
    "@SOUL.md\n@USER.md\n@visual-presentation.md\nRules\n",
  );
  writeFileSync(join(source, "SOUL.md"), "Soul\n");
  writeFileSync(join(source, "USER.md"), "User\n");
  writeFileSync(join(source, "visual-presentation.md"), "Visual\n");
  return { source, destination, root };
}

function run(
  paths: ReturnType<typeof fixture>,
  format?: string,
  check = false,
): Bun.SyncSubprocess<"pipe", "pipe"> {
  return Bun.spawnSync(
    [
      process.execPath,
      command,
      ...(check ? ["--check"] : []),
      paths.source,
      ...(check ? [] : [paths.destination]),
      ...(format === undefined ? [] : [format]),
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
}

function sizedFixture(
  bytes: number,
  multibyte = false,
): ReturnType<typeof fixture> {
  const paths = fixture();
  writeFileSync(join(paths.source, "AGENTS.md"), multibyte ? "é" : "a");
  writeFileSync(join(paths.source, "SOUL.md"), "");
  writeFileSync(
    join(paths.source, "USER.md"),
    "x".repeat(bytes - (multibyte ? multibyteCharacterBytes : 1)),
  );
  writeFileSync(join(paths.source, "visual-presentation.md"), "");
  return paths;
}

test.each(["markdown", "cursor-rule"])(
  "enforces the UTF-8 byte budget before writing %s output",
  (format) => {
    const overhead = format === "cursor-rule" ? cursorFrontmatterBytes : 0;
    for (const bytes of [
      maximumBudgetBytes - 1,
      maximumBudgetBytes,
      maximumBudgetBytes + 1,
    ]) {
      const paths = sizedFixture(bytes - overhead, true);
      mkdirSync(join(paths.root, ".codex"));
      writeFileSync(paths.destination, "preserve\n");
      const before = statSync(paths.destination);
      const result = run(paths, format);
      if (bytes <= maximumBudgetBytes) {
        expect(result.exitCode).toBe(0);
        expect(statSync(paths.destination).size).toBe(bytes);
      } else {
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("12289");
        expect(result.stderr.toString()).toContain("12288");
        expect(result.stderr.toString()).toContain("USER.md");
        expect(readFileSync(paths.destination, "utf8")).toBe("preserve\n");
        expect(statSync(paths.destination)).toMatchObject({
          ino: before.ino,
          mtimeMs: before.mtimeMs,
          ctimeMs: before.ctimeMs,
        });
      }
    }
  },
);

test("refuses oversized output even when it is already current", () => {
  const paths = sizedFixture(maximumBudgetBytes + 1);
  mkdirSync(join(paths.root, ".codex"));
  const current = `a${"x".repeat(maximumBudgetBytes)}`;
  writeFileSync(paths.destination, current);
  expect(run(paths).exitCode).toBe(1);
  expect(readFileSync(paths.destination, "utf8")).toBe(current);
});

test("counts the separate Cursor visual rule once in the complete budget", () => {
  const paths = sizedFixture(
    maximumBudgetBytes - cursorFrontmatterBytes - visualPreferenceBytes,
  );
  writeFileSync(
    join(paths.source, "visual-presentation.md"),
    "v".repeat(visualPreferenceBytes),
  );
  expect(run(paths, "cursor-rule").exitCode).toBe(0);
  expect(statSync(paths.destination).size).toBe(
    maximumBudgetBytes - visualPreferenceBytes,
  );
  writeFileSync(
    join(paths.source, "visual-presentation.md"),
    "v".repeat(visualPreferenceBytes + 1),
  );
  expect(run(paths, "cursor-rule").exitCode).toBe(1);
  expect(statSync(paths.destination).size).toBe(
    maximumBudgetBytes - visualPreferenceBytes,
  );
});

test("counts Claude import directives in addition to the imported bytes", () => {
  const paths = sizedFixture(maximumBudgetBytes);
  writeFileSync(join(paths.source, "AGENTS.md"), "@SOUL.md\na");
  expect(run(paths, "markdown", true).exitCode).toBe(0);
  expect(run(paths, "claude", true).exitCode).toBe(1);
});

test.each(["markdown", "cursor-rule", "claude"])(
  "measures %s without creating a destination",
  (format) => {
    const overhead = format === "cursor-rule" ? cursorFrontmatterBytes : 0;
    for (const bytes of [
      maximumBudgetBytes - 1,
      maximumBudgetBytes,
      maximumBudgetBytes + 1,
    ]) {
      const paths = sizedFixture(bytes - overhead, true);
      const result = run(paths, format, true);
      expect(result.exitCode).toBe(bytes <= maximumBudgetBytes ? 0 : 1);
      expect(
        (bytes <= maximumBudgetBytes
          ? result.stdout
          : result.stderr
        ).toString(),
      ).toContain(`${format}: ${bytes} / 12288 bytes`);
      expect(existsSync(join(paths.root, ".codex"))).toBeFalse();
    }
  },
);

test("assembles an always-applied Cursor rule from the common sources", () => {
  const paths = fixture();
  const result = run(paths, "cursor-rule");
  expect(result.exitCode).toBe(0);
  expect(readFileSync(paths.destination, "utf8")).toBe(
    "---\ndescription: Common agent instructions, persona and preferences\nalwaysApply: true\n---\nRules\nSoul\nUser\n",
  );
  utimesSync(paths.destination, new Date(0), new Date(0));
  const before = statSync(paths.destination);
  expect(run(paths, "cursor-rule").exitCode).toBe(0);
  expect(statSync(paths.destination).mtimeMs).toBe(before.mtimeMs);
});

test("rejects an unknown output format without changing the destination", () => {
  const paths = fixture();
  mkdirSync(join(paths.root, ".codex"));
  writeFileSync(paths.destination, "keep\n");
  expect(run(paths, "unknown").exitCode).not.toBe(0);
  expect(readFileSync(paths.destination, "utf8")).toBe("keep\n");
});

test.each(["markdown", "cursor-rule"])(
  "rejects unknown imports without changing %s output",
  (format) => {
    for (const ending of ["\n", "\r\n", ""]) {
      const paths = fixture();
      expect(run(paths, format).exitCode).toBe(0);
      const previous = readFileSync(paths.destination, "utf8");
      const before = statSync(paths.destination);
      writeFileSync(
        join(paths.source, "AGENTS.md"),
        `@SOUL.md\n@USER.md\n@visual-presentation.md\nRules\n@UNKNOWN.md${ending}`,
      );
      const result = run(paths, format);
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr.toString()).toContain(
        "Unknown instruction import: @UNKNOWN.md",
      );
      expect(readFileSync(paths.destination, "utf8")).toBe(previous);
      expect(statSync(paths.destination)).toMatchObject({
        ino: before.ino,
        mtimeMs: before.mtimeMs,
        ctimeMs: before.ctimeMs,
      });
    }
  },
);

test("assembles imports and stays silent without rewriting on replay", () => {
  const paths = fixture();
  expect(run(paths).exitCode).toBe(0);
  expect(readFileSync(paths.destination, "utf8")).toBe(
    "Rules\nSoul\nUser\nVisual\n",
  );
  utimesSync(paths.destination, new Date(0), new Date(0));
  const before = statSync(paths.destination);
  const replay = run(paths);
  expect(replay.exitCode).toBe(0);
  expect(replay.stdout.toString()).toBe("");
  expect(replay.stderr.toString()).toBe("");
  expect(statSync(paths.destination)).toMatchObject({
    ino: before.ino,
    mtimeMs: before.mtimeMs,
    ctimeMs: before.ctimeMs,
    mode: before.mode,
    size: before.size,
  });
  expect(readFileSync(paths.destination, "utf8")).toBe(
    "Rules\nSoul\nUser\nVisual\n",
  );
});

test.each(["markdown", "cursor-rule"])(
  "replaces %s output without writing through a symlink",
  (format) => {
    const paths = fixture();
    const external = join(paths.root, "external");
    writeFileSync(external, "preserve\n");
    mkdirSync(join(paths.root, ".codex"));
    symlinkSync(external, paths.destination);
    expect(run(paths, format).exitCode).toBe(0);
    expect(readFileSync(external, "utf8")).toBe("preserve\n");
    expect(
      readFileSync(paths.destination, "utf8").endsWith(
        format === "cursor-rule"
          ? "Rules\nSoul\nUser\n"
          : "Rules\nSoul\nUser\nVisual\n",
      ),
    ).toBeTrue();
  },
);

test.each(["markdown", "cursor-rule"])(
  "preserves %s output when a source cannot be read",
  (format) => {
    const paths = fixture();
    mkdirSync(join(paths.root, ".codex"));
    writeFileSync(paths.destination, "keep\n");
    rmSync(join(paths.source, "USER.md"));
    expect(run(paths, format).exitCode).not.toBe(0);
    expect(readFileSync(paths.destination, "utf8")).toBe("keep\n");
  },
);

test.each(["markdown", "cursor-rule"])(
  "preserves %s output when visual preferences cannot be read",
  (format) => {
    const paths = fixture();
    mkdirSync(join(paths.root, ".codex"));
    writeFileSync(paths.destination, "keep\n");
    rmSync(join(paths.source, "visual-presentation.md"));
    expect(run(paths, format).exitCode).not.toBe(0);
    expect(readFileSync(paths.destination, "utf8")).toBe("keep\n");
  },
);
