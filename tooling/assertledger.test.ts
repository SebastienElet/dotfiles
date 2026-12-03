import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { installAssertledger } from "./install-assertledger.ts";
import { tmpdir } from "node:os";

const directories: string[] = [];
const executableMode = 0o755;
const forwardedStatus = 23;
const checksumLength = 64;
const release =
  "https://github.com/hoklims/assertledger/releases/download/v3.1.0";
const target =
  process.platform === "darwin"
    ? "aarch64-apple-darwin"
    : `${process.arch === "arm64" ? "aarch64" : "x86_64"}-unknown-linux-gnu`;
const archiveBase = `assertledger-v3.1.0-${target}`;
const archiveName = `${archiveBase}.tar.gz`;

interface Fixture {
  readonly home: string;
  readonly repository: string;
  readonly binary: string;
  readonly candidate: string;
  readonly versionFile: string;
  readonly assets: Map<string, Uint8Array>;
  readonly refreshAssets: () => void;
  readonly download: (url: string) => Promise<Uint8Array>;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function nativeFixture(candidate: string, version = "3.1.0"): void {
  const source = `#include <stdio.h>
#include <string.h>
#include <unistd.h>
int main(int argc, char **argv) {
  if (argc > 1 && strcmp(argv[1], "version") == 0) {
    puts("assertledger ${version}"); return 0;
  }
  if (argc == 1) {
    printf("%d\\n", getpid());
    fflush(stdout); pause(); return 0;
  }
  for (int i = 1; i < argc; i++) printf("%zu:%s\\n", strlen(argv[i]), argv[i]);
  return 23;
}
`;
  const result = Bun.spawnSync(["cc", "-x", "c", "-o", candidate, "-"], {
    stdin: Buffer.from(source),
    cwd: "/",
  });
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.toString());
  }
}

function releaseAssets(candidate: string): Map<string, Uint8Array> {
  const root = dirname(dirname(candidate));
  const archive = join(root, archiveName);
  const result = Bun.spawnSync([
    "tar",
    "-czf",
    archive,
    "-C",
    root,
    archiveBase,
  ]);
  if (result.exitCode !== 0) {
    throw new Error(result.stderr.toString());
  }
  const bytes = readFileSync(archive);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  return new Map([
    [`${release}/${archiveName}`, bytes],
    [`${release}/SHA256SUMS.txt`, Buffer.from(`${checksum}  ${archiveName}\n`)],
  ]);
}

function fixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "assertledger-native-"));
  directories.push(root);
  const home = join(root, "home with 'quotes'");
  const repository = join(root, "repository");
  const candidate = join(root, archiveBase, "assertledger");
  mkdirSync(dirname(candidate), { recursive: true });
  nativeFixture(candidate);
  const versionFile = join(
    repository,
    "node_modules/@sebastienelet/agent-skills/skills/assertledger/version.env",
  );
  mkdirSync(dirname(versionFile), { recursive: true });
  writeFileSync(versionFile, "ASSERTLEDGER_VERSION=3.1.0\n");
  const assets = releaseAssets(candidate);
  const download = (url: string): Promise<Uint8Array> => {
    const bytes = assets.get(url);
    return bytes === undefined
      ? Promise.reject(new Error(`Download failed: ${url}`))
      : Promise.resolve(bytes);
  };
  return {
    home,
    repository,
    binary: join(home, ".local/bin/assertledger"),
    candidate,
    versionFile,
    assets,
    refreshAssets: (): void => {
      assets.clear();
      for (const [url, bytes] of releaseAssets(candidate)) {
        assets.set(url, bytes);
      }
    },
    download,
  };
}

async function install(
  setup: Pick<Fixture, "repository" | "home" | "download">,
): Promise<void> {
  await installAssertledger(setup.repository, setup.home, setup.download);
}

test("installs a verified native binary without Node or npm and preserves arguments and status", async () => {
  const setup = fixture();
  await install(setup);
  expect(readFileSync(setup.binary)).toEqual(readFileSync(setup.candidate));
  const version = Bun.spawnSync([setup.binary, "version"], {
    env: { HOME: setup.home, PATH: "/usr/bin:/bin" },
  });
  expect(version.exitCode).toBe(0);
  expect(version.stdout.toString()).toBe("assertledger 3.1.0\n");
  const result = Bun.spawnSync([setup.binary, "a b", "", "$HOME", "--json"], {
    env: { HOME: setup.home, PATH: "/usr/bin:/bin" },
  });
  expect(result.exitCode).toBe(forwardedStatus);
  expect(result.stdout.toString()).toBe("3:a b\n0:\n5:$HOME\n6:--json\n");
});

test("reinstallation preserves the binary inode and rejects divergent files and links", async () => {
  const setup = fixture();
  await install(setup);
  const inode = lstatSync(setup.binary).ino;
  await install(setup);
  expect(lstatSync(setup.binary).ino).toBe(inode);
  writeFileSync(setup.binary, "third-party\n");
  expect(install(setup)).rejects.toThrow("not a managed AssertLedger entry");
  expect(readFileSync(setup.binary, "utf8")).toBe("third-party\n");
  rmSync(setup.binary);
  symlinkSync("missing-third-party", setup.binary);
  expect(install(setup)).rejects.toThrow("not a managed AssertLedger entry");
  expect(readlinkSync(setup.binary)).toBe("missing-third-party");
});

test("reinstallation restores owner permissions needed to launch", async () => {
  const setup = fixture();
  await install(setup);
  const groupExecutableMode = 0o654;
  chmodSync(setup.binary, groupExecutableMode);
  await install(setup);
  const result = Bun.spawnSync([setup.binary, "version"], {
    env: { PATH: "/usr/bin:/bin" },
  });
  expect(result.exitCode).toBe(0);
  expect(lstatSync(setup.binary).mode & executableMode).toBe(executableMode);
  expect(result.stdout.toString()).toBe("assertledger 3.1.0\n");
});

test("replaces the exact legacy Node launcher even when its runtime and npm package are absent", async () => {
  const setup = fixture();
  mkdirSync(dirname(setup.binary), { recursive: true });
  const quotedHome = setup.home.replaceAll("'", String.raw`'\''`);
  writeFileSync(
    setup.binary,
    `#!/usr/bin/env bash\nexec '${quotedHome}/.volta/tools/image/node/26.13.1/bin/node' '${quotedHome}/.bun/install/global/node_modules/assertledger/dist/cli.js' "$@"\n`,
  );
  await install(setup);
  expect(readFileSync(setup.binary)).toEqual(readFileSync(setup.candidate));
});

test("refuses missing, malformed, duplicate or incorrect SHA-256 without replacing an entry", async () => {
  const setup = fixture();
  await install(setup);
  const inode = lstatSync(setup.binary).ino;
  const checksumUrl = `${release}/SHA256SUMS.txt`;
  const valid = setup.assets.get(checksumUrl);
  if (valid === undefined) {
    throw new Error("Missing fixture checksums");
  }
  const invalidChecksums = [
    "",
    "broken",
    `${"0".repeat(checksumLength)}  other.tar.gz\n`,
    `${"0".repeat(checksumLength)}  ${archiveName}\n`,
    Buffer.concat([valid, valid]).toString(),
  ];
  for (const checksums of invalidChecksums) {
    setup.assets.set(checksumUrl, Buffer.from(checksums));
    expect(install(setup)).rejects.toThrow();
    expect(lstatSync(setup.binary).ino).toBe(inode);
    expect(readFileSync(setup.binary)).toEqual(readFileSync(setup.candidate));
  }
  setup.assets.delete(checksumUrl);
  expect(install(setup)).rejects.toThrow("Download failed");
  expect(lstatSync(setup.binary).ino).toBe(inode);
});

test("refuses a corrupted archive before extracting or executing it", () => {
  const setup = fixture();
  setup.assets.set(`${release}/${archiveName}`, Buffer.from("unverified"));
  expect(install(setup)).rejects.toThrow("SHA-256");
  expect(existsSync(setup.binary)).toBe(false);
});

test("propagates archive download and extraction failures without publishing an entry", () => {
  const setup = fixture();
  setup.assets.delete(`${release}/${archiveName}`);
  expect(install(setup)).rejects.toThrow("Download failed");
  const bytes = Buffer.from("not an archive");
  const checksum = createHash("sha256").update(bytes).digest("hex");
  setup.assets.set(`${release}/${archiveName}`, bytes);
  setup.assets.set(
    `${release}/SHA256SUMS.txt`,
    Buffer.from(`${checksum}  ${archiveName}\n`),
  );
  expect(install(setup)).rejects.toThrow("extract");
  expect(existsSync(setup.binary)).toBe(false);
});

test("refuses wrong versions, failed probes, missing binaries and symbolic links in verified archives", () => {
  const setup = fixture();
  nativeFixture(setup.candidate, "0.0.0");
  setup.refreshAssets();
  expect(install(setup)).rejects.toThrow("AssertLedger 3.1.0 is required");
  writeFileSync(setup.candidate, "not executable\n");
  setup.refreshAssets();
  expect(install(setup)).rejects.toThrow("AssertLedger 3.1.0 is required");
  rmSync(setup.candidate);
  setup.refreshAssets();
  expect(install(setup)).rejects.toThrow();
  symlinkSync("/bin/sh", setup.candidate);
  setup.refreshAssets();
  expect(install(setup)).rejects.toThrow("regular file");
  expect(existsSync(setup.binary)).toBe(false);
});

test("refuses malformed or absent version pins and invalid destination parents", () => {
  const setup = fixture();
  writeFileSync(setup.versionFile, "ASSERTLEDGER_VERSION=latest\n");
  expect(install(setup)).rejects.toThrow("Invalid string");
  rmSync(setup.versionFile);
  expect(install(setup)).rejects.toThrow("ENOENT");
  writeFileSync(setup.versionFile, "ASSERTLEDGER_VERSION=3.1.0\n");
  mkdirSync(join(setup.home, ".local"), { recursive: true });
  writeFileSync(dirname(setup.binary), "keep\n");
  expect(install(setup)).rejects.toThrow("ENOTDIR");
  expect(existsSync(setup.binary)).toBe(false);
});

test("native execution preserves process identity and interruption", async () => {
  const setup = fixture();
  await install(setup);
  const child = Bun.spawn([setup.binary], {
    env: { PATH: "/usr/bin:/bin" },
    stdout: "pipe",
    stderr: "pipe",
  });
  try {
    const reader = child.stdout.getReader();
    const first = await reader.read();
    expect(Number(new TextDecoder().decode(first.value).trim())).toBe(
      child.pid,
    );
    child.kill("SIGINT");
    await child.exited;
    expect(child.signalCode).toBe("SIGINT");
  } finally {
    child.kill();
    await child.exited;
  }
});
