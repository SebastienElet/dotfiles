import { checkCommand, reportCheckFailure } from "./check-command.ts";
import {
  cspellFilePatterns,
  requiredFiles,
  skillMarkdownPaths,
} from "./skill-markdown-paths.ts";
import { join, resolve } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { z } from "zod";

const argumentOffset = 2;
const filesSchema = z.array(z.string().min(1)).min(1);

function runCSpell(
  arguments_: readonly string[],
  env: Readonly<NodeJS.ProcessEnv>,
): Bun.SyncSubprocess<"pipe", "pipe"> {
  return checkCommand(
    ["bun", "x", "--bun", "--no-install", "cspell", ...arguments_],
    { env },
  );
}

function verifyDictionary(
  config: string,
  env: Readonly<NodeJS.ProcessEnv>,
): void {
  const trace = runCSpell(
    [
      "trace",
      "--config",
      config,
      "--dictionary-path",
      "full",
      "--all",
      "rclone",
    ],
    env,
  );
  process.stdout.write(trace.stdout);
  process.stderr.write(trace.stderr);
  if (
    !trace.stdout
      .toString()
      .includes(join(z.string().parse(env.HOME), ".config/cspell/user.txt"))
  ) {
    throw new Error(
      "CSpell trace did not resolve the deployed user dictionary",
    );
  }
}

function main(): void {
  const patterns = process.argv.slice(argumentOffset);
  const files = requiredFiles(
    filesSchema.parse(patterns.length === 0 ? cspellFilePatterns : patterns),
  );
  const skills = skillMarkdownPaths();
  const home = mkdtempSync(join(tmpdir(), "cspell-check-"));
  const env = { ...process.env, HOME: home };
  const config = join(home, "cspell.json");
  try {
    mkdirSync(join(home, ".config/cspell"), { recursive: true });
    symlinkSync(resolve("home/cspell.json"), config);
    symlinkSync(
      resolve("home/.config/cspell/user.txt"),
      join(home, ".config/cspell/user.txt"),
    );
    verifyDictionary(config, env);
    for (const selection of [
      ["--file", ...files],
      ["--force-check", "--file", ...skills],
    ]) {
      const lint = runCSpell(["lint", "--config", config, ...selection], env);
      process.stdout.write(lint.stdout);
      process.stderr.write(lint.stderr);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  reportCheckFailure(error);
}
