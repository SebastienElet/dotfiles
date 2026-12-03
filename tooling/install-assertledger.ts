import {
  chmodSync,
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";

const argumentsSchema = z.tuple([z.string().min(1), z.string().min(1)]);
const versionSchema = z
  .string()
  .regex(/^ASSERTLEDGER_VERSION=\d+\.\d+\.\d+\s*$/u);
const checksumEntrySchema = z
  .tuple([z.string().regex(/^[\da-f]{64}$/iu), z.string().min(1)])
  .readonly();
const targets = {
  "darwin-arm64": "aarch64-apple-darwin",
  "linux-arm64": "aarch64-unknown-linux-gnu",
  "linux-x64": "x86_64-unknown-linux-gnu",
};
const targetSchema = z.enum(["darwin-arm64", "linux-arm64", "linux-x64"]);
const ownerReadAndExecute = 0o500;
const executableMode = 0o755;
const argumentOffset = 2;
const downloadTimeout = 30_000;
type DownloadAsset = (url: string) => Promise<Uint8Array>;

async function downloadAsset(url: string): Promise<Uint8Array> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(downloadTimeout),
  });
  if (!response.ok) {
    throw new Error(`Download failed (${response.status}): ${url}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", String.raw`'\''`)}'`;
}

function legacyLauncherContent(home: string, version: string): string {
  const node = join(home, ".volta/tools/image/node", version, "bin/node");
  const cli = join(
    home,
    ".bun/install/global/node_modules/assertledger/dist/cli.js",
  );
  return `#!/usr/bin/env bash\nexec ${shellQuote(node)} ${shellQuote(cli)} "$@"\n`;
}

function verifyArchive(
  archive: Readonly<ArrayLike<number>>,
  checksums: string,
  name: string,
): void {
  const entries = z.array(checksumEntrySchema).parse(
    checksums
      .trim()
      .split(/\r?\n/u)
      .map((line) => line.trim().split(/\s+/u)),
  );
  const [[expected]] = z
    .tuple([checksumEntrySchema])
    .parse(
      entries.filter(([, filename]) => filename.replace(/^\*/u, "") === name),
    );
  const actual = createHash("sha256")
    .update(Uint8Array.from(archive))
    .digest("hex");
  if (actual !== expected.toLowerCase()) {
    throw new Error(`SHA-256 verification failed for ${name}`);
  }
}

function verifyBinary(candidate: string, version: string): void {
  if (!lstatSync(candidate).isFile()) {
    throw new Error(`${candidate} is not a regular file`);
  }
  try {
    const probe = Bun.spawnSync([candidate, "version"], {
      timeout: downloadTimeout,
    });
    if (
      probe.exitCode === 0 &&
      probe.stdout.toString() === `assertledger ${version}\n`
    ) {
      return;
    }
    throw new Error(probe.stderr.toString());
  } catch (error) {
    throw new Error(
      `AssertLedger ${version} is required at ${candidate}: ${String(error)}`,
      { cause: error },
    );
  }
}

function alreadyInstalled(
  destination: string,
  candidate: string,
  home: string,
): boolean {
  const metadata = lstatSync(destination, { throwIfNoEntry: false });
  if (metadata === undefined) {
    return false;
  }
  if (!metadata.isFile()) {
    throw new Error(`${destination} is not a managed AssertLedger entry`);
  }
  const previous = readFileSync(destination);
  if (previous.equals(readFileSync(candidate))) {
    return (metadata.mode & ownerReadAndExecute) === ownerReadAndExecute;
  }
  const previousText = previous.toString("utf8");
  const previousVersion = /\/node\/(?<version>\d+\.\d+\.\d+)\/bin\/node/u.exec(
    previousText,
  )?.groups?.version;
  if (
    previousVersion === undefined ||
    previousText !== legacyLauncherContent(home, previousVersion)
  ) {
    throw new Error(`${destination} is not a managed AssertLedger entry`);
  }
  return false;
}

function publishBinary(home: string, candidate: string): void {
  const destination = join(home, ".local/bin/assertledger");
  if (alreadyInstalled(destination, candidate, home)) {
    return;
  }
  mkdirSync(dirname(destination), { recursive: true });
  const temporary = `${destination}.${randomUUID()}`;
  try {
    copyFileSync(candidate, temporary, constants.COPYFILE_EXCL);
    chmodSync(temporary, executableMode);
    renameSync(temporary, destination);
  } finally {
    rmSync(temporary, { force: true });
  }
}

async function installAssertledger(
  repository: string,
  home: string,
  download: DownloadAsset = downloadAsset,
): Promise<void> {
  const version = versionSchema
    .parse(
      readFileSync(
        join(
          repository,
          "node_modules/@sebastienelet/agent-skills/skills/assertledger/version.env",
        ),
        "utf8",
      ),
    )
    .trim()
    .slice("ASSERTLEDGER_VERSION=".length);
  const target =
    targets[targetSchema.parse(`${process.platform}-${process.arch}`)];
  const archiveBase = `assertledger-v${version}-${target}`;
  const archiveName = `${archiveBase}.tar.gz`;
  const release = `https://github.com/hoklims/assertledger/releases/download/v${version}`;
  const checksums = await download(`${release}/SHA256SUMS.txt`);
  const archive = await download(`${release}/${archiveName}`);
  verifyArchive(
    archive,
    new TextDecoder("utf-8", { fatal: true }).decode(checksums),
    archiveName,
  );
  const temporary = mkdtempSync(join(tmpdir(), "assertledger-install-"));
  try {
    const archivePath = join(temporary, archiveName);
    writeFileSync(archivePath, archive);
    const extraction = Bun.spawnSync(
      ["tar", "-xzf", archivePath, "-C", temporary],
      { timeout: downloadTimeout },
    );
    if (extraction.exitCode !== 0) {
      throw new Error(
        `Cannot extract ${archiveName}: ${extraction.stderr.toString()}`,
      );
    }
    const candidate = join(temporary, archiveBase, "assertledger");
    verifyBinary(candidate, version);
    publishBinary(home, candidate);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    const [repository, home] = argumentsSchema.parse(
      process.argv.slice(argumentOffset),
    );
    await installAssertledger(repository, home);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}

export { installAssertledger };
