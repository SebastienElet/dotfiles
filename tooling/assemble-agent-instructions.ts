import { dirname, join } from "node:path";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { z } from "zod";

const outputFormatSchema = z.enum(["markdown", "cursor-rule"]);
const argumentsSchema = z.union([
  z
    .tuple([
      z.literal("--check"),
      z.string().min(1),
      z.enum(["markdown", "cursor-rule", "claude"]).default("markdown"),
    ])
    .transform(
      ([, source, format]: readonly [
        "--check",
        string,
        "markdown" | "cursor-rule" | "claude",
      ]) => ({
        mode: "check" as const,
        source,
        format,
      }),
    ),
  z
    .tuple([
      z
        .string()
        .min(1)
        .refine((value) => value !== "--check"),
      z.string().min(1),
      outputFormatSchema.default("markdown"),
    ])
    .transform(
      ([source, destination, format]: readonly [
        string,
        string,
        z.infer<typeof outputFormatSchema>,
      ]) => ({
        mode: "write" as const,
        source,
        destination,
        format,
      }),
    ),
]);
const instructionImportSchema = z.enum([
  "SOUL.md",
  "USER.md",
  "visual-presentation.md",
]);
const argumentOffset = 2;
const failure = 1;
const maximumInstructionBytes = 12_288;
type Invocation = Readonly<z.infer<typeof argumentsSchema>>;
type InstructionPart = Readonly<{ name: string; contents: string }>;
type PartSize = Readonly<{ name: string; bytes: number }>;

function isCurrent(destination: string, expected: string): boolean {
  try {
    return (
      lstatSync(destination).isFile() &&
      readFileSync(destination, "utf8") === expected
    );
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

function readInstructions(
  source: string,
  format: Invocation["format"],
): Readonly<{ contents: string; measurement: string }> {
  const frontmatter =
    format === "cursor-rule"
      ? "---\ndescription: Common agent instructions, persona and preferences\nalwaysApply: true\n---\n"
      : "";
  const agents = readFileSync(join(source, "AGENTS.md"), "utf8");
  const expanded = agents.replaceAll(
    /^@(?<importPath>[^\r\n]*)(?:\r?\n|$)/gmu,
    (_match, importPath: string) => {
      if (!instructionImportSchema.safeParse(importPath).success) {
        throw new Error(`Unknown instruction import: @${importPath}`);
      }
      return "";
    },
  );
  const parts = [
    { name: "frontmatter", contents: frontmatter },
    { name: "AGENTS.md", contents: format === "claude" ? agents : expanded },
    ...instructionImportSchema.options.map((name) => ({
      name,
      contents: readFileSync(join(source, name), "utf8"),
    })),
  ];
  const sizes = parts.map(({ name, contents }: InstructionPart) => ({
    name,
    bytes: Buffer.byteLength(contents, "utf8"),
  }));
  const bytes = sizes.reduce((total, part: PartSize) => total + part.bytes, 0);
  const measurement = `${format}: ${bytes} / ${maximumInstructionBytes} bytes (${sizes.map((part: PartSize) => `${part.name}: ${part.bytes}`).join(", ")})`;
  if (bytes > maximumInstructionBytes) {
    throw new Error(`Instruction size limit exceeded: ${measurement}`);
  }
  return {
    contents: parts
      .filter(
        (part: InstructionPart) =>
          format !== "cursor-rule" || part.name !== "visual-presentation.md",
      )
      .map((part: InstructionPart) => part.contents)
      .join(""),
    measurement,
  };
}

function assembleInstructions(invocation: Invocation): void {
  const { contents: expected, measurement } = readInstructions(
    invocation.source,
    invocation.format,
  );
  if (invocation.mode === "check") {
    process.stdout.write(`${measurement}\n`);
    return;
  }
  const { destination } = invocation;
  if (isCurrent(destination, expected)) {
    return;
  }
  mkdirSync(dirname(destination), { recursive: true });
  const temporary = `${destination}.expected.${process.pid}`;
  try {
    writeFileSync(temporary, expected, { flag: "wx" });
    renameSync(temporary, destination);
  } finally {
    rmSync(temporary, { force: true });
  }
}

if (import.meta.main) {
  try {
    const invocation = argumentsSchema.parse(
      process.argv.slice(argumentOffset),
    );
    assembleInstructions(invocation);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = failure;
  }
}
