import { z } from "zod";

type Kind = "formulae" | "casks";
type Versions = Readonly<Record<string, string>>;
type Lock = Readonly<Record<Kind, Versions>>;
type Entry = readonly [string, string];
type Package = Readonly<{
  names: readonly string[];
  available: string;
  installed: string | undefined;
}>;

const kinds: readonly Kind[] = ["formulae", "casks"];
const argumentOffset = 2;
const selectionOffset = 2;
const tapQualifiedSegments = 3;
const jsonIndentation = 2;
// ADR-013 mandates the WezTerm nightly cask, which Homebrew only publishes as version "latest".
const unlockedCasks = new Set(["claude", "wezterm@nightly"]);
const exactVersion = z
  .string()
  .regex(/^[0-9][^\s]*$/u, "expected an exact version");
const lockSchema = z
  .object({
    formulae: z.record(z.string(), exactVersion),
    casks: z.record(z.string(), exactVersion),
  })
  .strict();
const formulaSchema = z
  .object({
    name: z.string(),
    full_name: z.string(),
    versions: z.object({ stable: z.string() }).readonly(),
    revision: z.number().int().nonnegative(),
    linked_keg: z.string().nullable(),
    installed: z.array(z.object({ version: z.string() }).readonly()).readonly(),
  })
  .readonly();
const caskSchema = z.object({
  token: z.string(),
  full_token: z.string(),
  version: z.string(),
  installed: z.string().nullable(),
});
const infoSchema = z.object({
  formulae: z.array(formulaSchema),
  casks: z.array(caskSchema),
});
const packageName = z
  .string()
  .regex(/^[a-z0-9][\w@.+-]*(?:\/[\w@.+-]+){0,2}$/u);
const selectionSchema = z
  .string()
  .regex(
    /^(?:--(?:formula|cask)=[a-z0-9][\w@.+/-]*|[^-].*)$/u,
    "expected a Brewfile path, --formula=name or --cask=name",
  );
const invocationSchema = z.union([
  z.tuple([z.literal("verify-catalog"), z.string()]).rest(selectionSchema),
  z.tuple([z.literal("verify-installed"), z.string()]).rest(selectionSchema),
  z.tuple([z.literal("refresh"), z.string()]).rest(selectionSchema),
]);

function brew(
  commandArguments: readonly string[],
  stderr: "inherit" | "ignore" = "inherit",
): string {
  const result = Bun.spawnSync(["brew", ...commandArguments], {
    env: {
      ...process.env,
      PATH: `${process.env.PATH ?? ""}:/opt/homebrew/bin:/usr/local/bin`,
      HOMEBREW_NO_AUTO_UPDATE: "1",
    },
    stderr,
  });
  if (result.exitCode !== 0) {
    throw new Error(`brew ${commandArguments.join(" ")} failed`);
  }
  return result.stdout.toString();
}

function parsePackages(output: string): Record<Kind, Package[]> {
  const info = infoSchema.parse(JSON.parse(output));
  return {
    formulae: info.formulae.map((formula) => ({
      names: [formula.full_name, formula.name],
      available:
        formula.revision === 0
          ? formula.versions.stable
          : `${formula.versions.stable}_${formula.revision}`,
      installed: formula.linked_keg ?? formula.installed.at(-1)?.version,
    })),
    casks: info.casks.map((cask) => ({
      names: [cask.full_token, cask.token],
      available: cask.version,
      installed: cask.installed ?? undefined,
    })),
  };
}

function find(packages: readonly Package[], name: string): Package | undefined {
  return packages.find((candidate) => candidate.names.includes(name));
}

function isTapQualified(name: string): boolean {
  return name.split("/").length === tapQualifiedSegments;
}

function infoFor(
  kind: Kind,
  names: readonly string[],
  stderr: "inherit" | "ignore" = "inherit",
): Package[] {
  const flag = kind === "formulae" ? "--formula" : "--cask";
  return parsePackages(brew(["info", "--json=v2", flag, ...names], stderr))[
    kind
  ];
}

function tapPackage(kind: Kind, name: string): Package[] {
  try {
    return infoFor(kind, [name], "ignore");
  } catch {
    return [];
  }
}

function queryCatalog(lock: Lock): Record<Kind, Package[]> {
  const query = (kind: Kind): Package[] => {
    const names = Object.keys(lock[kind]);
    const core = names.filter((name) => !isTapQualified(name));
    return [
      ...(core.length === 0 ? [] : infoFor(kind, core)),
      ...names
        .filter((name) => isTapQualified(name))
        .flatMap((name) => tapPackage(kind, name)),
    ];
  };
  return { formulae: query("formulae"), casks: query("casks") };
}

function selectionNames(kind: Kind, selection: string): string[] {
  if (selection.startsWith("--")) {
    const prefix = kind === "formulae" ? "--formula=" : "--cask=";
    return selection.startsWith(prefix)
      ? [packageName.parse(selection.slice(prefix.length))]
      : [];
  }
  return z.array(packageName).parse(
    brew([
      "bundle",
      "list",
      kind === "formulae" ? "--formula" : "--cask",
      `--file=${selection}`,
    ])
      .split("\n")
      .filter((name) => name !== ""),
  );
}

function selectLock(lock: Lock, selections: readonly string[]): Lock {
  if (selections.length === 0) {
    return lock;
  }
  const entries = (kind: Kind): Entry[] =>
    selections.flatMap((selection) =>
      selectionNames(kind, selection).flatMap((name): Entry[] => {
        if (kind === "casks" && unlockedCasks.has(name)) {
          return [];
        }
        const matches = Object.entries(lock[kind]).filter(
          ([key]: Entry) => key === name || key.endsWith(`/${name}`),
        );
        if (matches.length === 0) {
          throw new Error(`${selection}: ${name} has no locked version`);
        }
        if (matches.length !== 1) {
          throw new Error(
            `${selection}: ${name} has ambiguous locked versions`,
          );
        }
        return matches;
      }),
    );
  return {
    formulae: Object.fromEntries(entries("formulae")),
    casks: Object.fromEntries(entries("casks")),
  };
}

function verifyCatalog(lock: Lock): string[] {
  const catalog = queryCatalog(lock);
  return kinds.flatMap((kind) =>
    Object.entries(lock[kind]).flatMap(([name, version]: Entry) => {
      const available = find(catalog[kind], name)?.available;
      return available === version
        ? []
        : [`${name}: locked ${version}, catalog ${available ?? "missing"}`];
    }),
  );
}

function verifyInstalled(
  lock: Lock,
  scope: "all-installed" | "selected",
): string[] {
  const query = (kind: Kind): Package[] => {
    const names = Object.keys(lock[kind]);
    return names.length === 0 ? [] : infoFor(kind, names);
  };
  const installed =
    scope === "all-installed"
      ? parsePackages(brew(["info", "--json=v2", "--installed"]))
      : { formulae: query("formulae"), casks: query("casks") };
  return kinds.flatMap((kind) =>
    Object.entries(lock[kind]).flatMap(([name, version]: Entry) => {
      const current = find(installed[kind], name)?.installed;
      return current === undefined || current === version
        ? []
        : [`${name}: locked ${version}, installed ${current}`];
    }),
  );
}

async function refresh(
  path: string,
  lock: Lock,
  selections: readonly string[],
): Promise<void> {
  const selected = selectLock(lock, selections);
  const catalog = queryCatalog(selected);
  const missing = kinds.flatMap((kind) =>
    Object.keys(selected[kind]).filter(
      (name) => find(catalog[kind], name) === undefined,
    ),
  );
  if (selections.length > 0 && missing.length > 0) {
    throw new Error(
      missing.map((name) => `${name}: catalog missing`).join("; "),
    );
  }
  const refreshed = Object.fromEntries(
    kinds.map((kind) => [
      kind,
      Object.fromEntries(
        Object.entries(lock[kind]).map(([name, version]: Entry) => [
          name,
          selected[kind][name] === undefined
            ? version
            : (find(catalog[kind], name)?.available ?? version),
        ]),
      ),
    ]),
  );
  await Bun.write(
    path,
    `${JSON.stringify(lockSchema.parse(refreshed), null, jsonIndentation)}\n`,
  );
}

async function main(): Promise<number> {
  const invocation = invocationSchema.parse(Bun.argv.slice(argumentOffset));
  const [command, path] = invocation;
  const lock = lockSchema.parse(await Bun.file(path).json());
  const selections = invocation.slice(selectionOffset);
  if (command === "refresh") {
    await refresh(path, lock, selections);
    return 0;
  }
  const selected = selectLock(lock, selections);
  const failures =
    command === "verify-catalog"
      ? verifyCatalog(selected)
      : verifyInstalled(
          selected,
          selections.length === 0 ? "all-installed" : "selected",
        );
  if (failures.length === 0) {
    return 0;
  }
  for (const failure of failures) {
    process.stderr.write(`homebrew-lock: ${failure}\n`);
  }
  const refreshArguments = [path, ...selections]
    .map((argument) => `'${argument.replaceAll("'", String.raw`'\''`)}'`)
    .join(" ");
  process.stderr.write(
    `homebrew-lock: exact versions remain required; after \`brew update\`, review and commit the lock change from \`"$HOME/.moon/bin/moon" exec repository:homebrew-lock -- refresh ${refreshArguments}\`, then retry installation (README: Homebrew recovery)\n`,
  );
  return 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(
    `homebrew-lock: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
