import { afterEach, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";

const source = join(import.meta.dir, "..");
const roots: string[] = [];
const bitbucketSecretLength = 64;
const jsonIndentation = 2;
const tokenWordRepetitions = 4;
const token = `ghp_${"fictitious".repeat(tokenWordRepetitions)}`;
const environment = {
  ...process.env,
  CI: "true",
  GITHUB_ACTIONS: "true",
  GITHUB_REF: "refs/pull/1/merge",
  GITHUB_BASE_REF: "unrelated-parent",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

function run(
  root: string,
  args: readonly string[],
): Bun.SyncSubprocess<"pipe", "pipe"> {
  return Bun.spawnSync([...args], {
    cwd: root,
    env: environment,
  });
}

function git(root: string, ...args: readonly string[]): void {
  expect(run(root, ["git", ...args]).exitCode).toBe(0);
}

function scan(root: string): Bun.SyncSubprocess<"pipe", "pipe"> {
  return run(root, [
    "gitleaks",
    "git",
    "--config",
    ".gitleaks.toml",
    "--redact=100",
    "--no-banner",
    "--ignore-gitleaks-allow",
    "--gitleaks-ignore-path",
    "/dev/null",
    "--log-opts=--all --full-history -m --text --no-textconv --no-ext-diff --no-renames",
  ]);
}

async function repository(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "gitleaks-fictitious-test-"));
  roots.push(root);
  await mkdir(join(root, "tooling"));
  await cp(join(source, ".gitleaks.toml"), join(root, ".gitleaks.toml"));
  await cp(
    join(source, "tooling/pre-commit"),
    join(root, "tooling/pre-commit"),
  );
  git(root, "init", "-q");
  git(root, "config", "user.email", "fixture@example.invalid");
  git(root, "config", "user.name", "Fictitious fixture");
  git(root, "add", ".");
  git(root, "commit", "-qm", "clean fixture");
  await cp(
    join(root, "tooling/pre-commit"),
    join(root, ".git/hooks/pre-commit"),
  );
  return root;
}

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

test("the installed hook accepts a clean commit and refuses a fictitious indexed token", async () => {
  const root = await repository();
  await writeFile(join(root, "clean.txt"), "ordinary content");
  await writeFile(join(root, ".env.example"), "ordinary content");
  git(root, "add", "clean.txt", ".env.example");
  git(root, "commit", "-qm", "clean change");
  await writeFile(join(root, "token.txt"), token);
  git(root, "add", "token.txt");
  await writeFile(join(root, "token.txt"), "working tree cleaned");
  const result = run(root, ["git", "commit", "-qm", "fictitious token"]);
  expect(result.exitCode).not.toBe(0);
  expect(result.stderr.toString()).not.toContain(token);
});

test("the CI scan refuses a fictitious token committed then deleted", async () => {
  const root = await repository();
  expect(scan(root).exitCode).toBe(0);
  await writeFile(join(root, "token.txt"), token);
  git(root, "add", "token.txt");
  git(
    root,
    "-c",
    "core.hooksPath=/dev/null",
    "commit",
    "-qm",
    "fictitious token",
  );
  git(root, "rm", "-q", "token.txt");
  git(root, "commit", "-qm", "delete fictitious token");
  const result = scan(root);
  expect(result.exitCode).not.toBe(0);
  expect(result.stdout.toString() + result.stderr.toString()).not.toContain(
    token,
  );
});

test("une ancienne fixture AWS est acceptée dans l’historique et un jeton voisin est refusé", async () => {
  const root = await repository();
  const path =
    "tooling/arnes/tests/measure_hook/collection_boundaries/redaction.rs";
  await mkdir(
    join(root, "tooling/arnes/tests/measure_hook/collection_boundaries"),
    { recursive: true },
  );
  const prefix = "AKIA";
  const example = `${prefix}ABCDEFGHIJKLMNOP`;
  await writeFile(join(root, path), example);
  git(root, "add", path);
  git(root, "commit", "-qm", "known harmless fixture");
  git(root, "rm", "-q", path);
  git(root, "commit", "-qm", "supprimer la fixture historique");
  expect(scan(root).exitCode).toBe(0);
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), `${example}\n${token}\n`);
  git(root, "add", path);
  expect(
    run(root, ["git", "commit", "-qm", "adjacent fictitious token"]).exitCode,
  ).not.toBe(0);
});

test("the CI scan accepts a deleted historical source digest", async () => {
  const root = await repository();
  const path =
    "harness/skills/linear-workflow/evals/2026-09-16/environment.json";
  await mkdir(join(root, "harness/skills/linear-workflow/evals/2026-09-16"), {
    recursive: true,
  });
  const digest = createHash("sha256")
    .update("public documentation")
    .digest("hex");
  const content = JSON.stringify(
    {
      source_sha256: {
        "harness/skills/linear-workflow/references/bitbucket.md": digest,
      },
    },
    null,
    jsonIndentation,
  );
  await writeFile(join(root, path), content);
  git(root, "add", path);
  git(root, "-c", "core.hooksPath=/dev/null", "commit", "-qm", "source digest");
  git(root, "rm", "-q", path);
  git(root, "commit", "-qm", "delete historical manifest");
  expect(scan(root).exitCode).toBe(0);
});

test.each(["another path", "another key", "non-digest", "adjacent secret"])(
  "the historical digest exception refuses %s",
  async (scenario) => {
    const root = await repository();
    const directory = "harness/skills/linear-workflow/evals/2026-09-16";
    const path = join(
      directory,
      scenario === "another path" ? "unexpected.json" : "environment.json",
    );
    await mkdir(join(root, directory), { recursive: true });
    const digest = createHash("sha256")
      .update("public documentation")
      .digest("hex");
    const secret = "fictitious"
      .repeat(bitbucketSecretLength)
      .slice(0, bitbucketSecretLength);
    const key =
      scenario === "another key"
        ? "bitbucket_client_secret"
        : "harness/skills/linear-workflow/references/bitbucket.md";
    const content = JSON.stringify(
      {
        source_sha256: {
          [key]: scenario === "non-digest" ? secret : digest,
          ...(scenario === "adjacent secret"
            ? { bitbucket_client_secret: secret }
            : {}),
        },
      },
      null,
      jsonIndentation,
    );
    await writeFile(join(root, path), content);
    git(root, "add", path);
    git(
      root,
      "-c",
      "core.hooksPath=/dev/null",
      "commit",
      "-qm",
      "fictitious secret",
    );
    const result = scan(root);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString() + result.stderr.toString()).not.toContain(
      scenario === "another path" || scenario === "another key"
        ? digest
        : secret,
    );
  },
);

test.each([".ENV", "ID_RSA", "backup.P12"])(
  "native rules refuse a private text file named %s",
  async (path) => {
    const root = await repository();
    await writeFile(join(root, path), "fictitious private content");
    git(root, "add", "-f", path);
    expect(
      run(root, ["git", "commit", "-qm", "private filename"]).exitCode,
    ).not.toBe(0);
  },
);
