import { afterEach, expect, test } from "bun:test";
import {
  catalog,
  cleanupFixtures,
  createFixture,
  lock,
  run,
} from "./homebrew-lock-test-support.ts";
import { join } from "node:path";
import { readFileSync } from "node:fs";

afterEach(cleanupFixtures);

test("accepts a catalog that matches every locked version", () => {
  const root = createFixture(lock, catalog);

  expect(run(root, "verify-catalog", "LOCK", "Brewfile")).toEqual({
    exitCode: 0,
    stdout: "",
    stderr: "",
  });
});

test("refuses a catalog version that differs from the lock", () => {
  const root = createFixture(lock, {
    ...catalog,
    formulae: [
      ...catalog.formulae.filter((formula) => formula.name !== "bat"),
      { name: "bat", full_name: "bat", stable: "0.27.0" },
    ],
  });

  const result = run(root, "verify-catalog", "LOCK", "Brewfile");

  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("bat: locked 0.26.1, catalog 0.27.0");
});

test("Brewfile checks ignore catalog drift and missing packages outside their scope", () => {
  const root = createFixture(lock, {
    ...catalog,
    formulae: catalog.formulae.filter((formula) => formula.name !== "mosh"),
  });

  expect(run(root, "verify-catalog", "LOCK", "Brewfile")).toEqual({
    exitCode: 0,
    stdout: "",
    stderr: "",
  });
});

test("Brewfile installed checks ignore installed versions outside their scope", () => {
  const root = createFixture(lock, {
    ...catalog,
    formulae: [
      { name: "bat", full_name: "bat", stable: "0.26.1", installed: "0.26.1" },
      { name: "mosh", full_name: "mosh", stable: "1.5.0", installed: "1.5.0" },
    ],
  });

  expect(run(root, "verify-installed", "LOCK", "Brewfile")).toEqual({
    exitCode: 0,
    stdout: "",
    stderr: "",
  });
});

test("an autonomous formula check ignores the Brewfiles and unrelated casks", () => {
  const root = createFixture(lock, {
    formulae: catalog.formulae,
    casks: [],
  });

  expect(run(root, "verify-catalog", "LOCK", "--formula=mosh")).toEqual({
    exitCode: 0,
    stdout: "",
    stderr: "",
  });
});

test("a scoped refresh restores checks without changing unrelated locked versions", () => {
  const root = createFixture(lock, {
    ...catalog,
    formulae: [
      { name: "bat", full_name: "bat", stable: "0.27.0" },
      { name: "mosh", full_name: "mosh", stable: "1.5.0" },
    ],
  });

  const refused = run(root, "verify-catalog", "LOCK", "--formula=bat");
  expect(refused.exitCode).toBe(1);
  expect(refused.stderr).toContain("catalog 0.27.0");
  expect(refused.stderr).toContain("--formula=bat");
  expect(refused.stderr).toContain(
    '"$HOME/.moon/bin/moon" exec repository:homebrew-lock -- refresh',
  );
  expect(run(root, "refresh", "LOCK", "--formula=bat").exitCode).toBe(0);
  expect(run(root, "verify-catalog", "LOCK", "--formula=bat")).toEqual({
    exitCode: 0,
    stdout: "",
    stderr: "",
  });
  expect(
    JSON.parse(readFileSync(join(root, "homebrew.lock.json"), "utf8")),
  ).toEqual({
    ...lock,
    formulae: { ...lock.formulae, bat: "0.27.0" },
  });
});

test("a selected cask rejects drift while leaving unrelated formulae out of scope", () => {
  const root = createFixture(lock, {
    ...catalog,
    formulae: [],
    casks: [{ token: "orbstack", full_token: "orbstack", version: "2.3.0" }],
  });
  const result = run(root, "verify-catalog", "LOCK", "--cask=orbstack");

  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain(
    "orbstack: locked 2.2.5,21124, catalog 2.3.0",
  );
  expect(result.stderr).not.toContain("bat:");
});

test("a scoped installed check still rejects drift in a required package", () => {
  const root = createFixture(lock, {
    ...catalog,
    formulae: [
      { name: "bat", full_name: "bat", stable: "0.27.0", installed: "0.27.0" },
    ],
  });
  const result = run(root, "verify-installed", "LOCK", "--formula=bat");

  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("bat: locked 0.26.1, installed 0.27.0");
});

test.each(["verify-catalog", "refresh"])(
  "%s refuses an ambiguous unqualified selection",
  (command) => {
    const ambiguous = {
      formulae: { "one/tap/tool": "1.0.0", "two/tap/tool": "2.0.0" },
      casks: {},
    };
    const root = createFixture(ambiguous, catalog);
    const result = run(root, command, "LOCK", "--formula=tool");

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("tool has ambiguous locked versions");
    expect(
      JSON.parse(readFileSync(join(root, "homebrew.lock.json"), "utf8")),
    ).toEqual(ambiguous);
  },
);

test.each(["--formula=unknown", "--cask=unknown", "--unknown=bat"])(
  "rejects unknown selection %s without rewriting the lock",
  (selection) => {
    const root = createFixture(lock, catalog);

    expect(run(root, "refresh", "LOCK", selection).exitCode).toBe(1);
    expect(
      JSON.parse(readFileSync(join(root, "homebrew.lock.json"), "utf8")),
    ).toEqual(lock);
  },
);

test("a failed catalog query leaves the lock unchanged during scoped recovery", () => {
  const root = createFixture(lock, { ...catalog, untrusted: ["bat"] });
  const result = run(root, "refresh", "LOCK", "--formula=bat");

  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("brew info --json=v2 --formula bat failed");
  expect(
    JSON.parse(readFileSync(join(root, "homebrew.lock.json"), "utf8")),
  ).toEqual(lock);
});

test.each(["unreachable", "missing"])(
  "scoped recovery refuses a %s tap without rewriting the lock",
  (state) => {
    const root = createFixture(lock, {
      ...catalog,
      formulae: [{ name: "bat", full_name: "bat", stable: "0.27.0" }],
      untrusted: state === "unreachable" ? ["owner/tap/tool"] : [],
    });
    const result = run(
      root,
      "refresh",
      "LOCK",
      "--formula=bat",
      "--formula=owner/tap/tool",
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("owner/tap/tool: catalog missing");
    expect(
      JSON.parse(readFileSync(join(root, "homebrew.lock.json"), "utf8")),
    ).toEqual(lock);
  },
);

test("refuses a Brewfile entry without a locked version", () => {
  const root = createFixture(lock, {
    ...catalog,
    brewfile: { formulae: ["bat", "fd"], casks: [] },
  });

  const result = run(root, "verify-catalog", "LOCK", "Brewfile");

  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("Brewfile: fd has no locked version");
});

test.each([
  { kind: "formulae", name: "owner/tap/tool" },
  { kind: "casks", name: "owner/tap/app" },
] as const)("refuses an unavailable selected tap $kind", ({ kind, name }) => {
  const root = createFixture(
    { ...lock, [kind]: { ...lock[kind], [name]: "1.0.0" } },
    { ...catalog, untrusted: [name] },
  );
  const selector = `${kind === "formulae" ? "--formula" : "--cask"}=${name}`;
  const result = run(root, "verify-catalog", "LOCK", selector);
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain(`${name}: locked 1.0.0, catalog missing`);
});

test("refuses an installed version that drifted from the lock", () => {
  const root = createFixture(lock, {
    ...catalog,
    formulae: [
      { name: "bat", full_name: "bat", stable: "0.27.0", installed: "0.27.0" },
      {
        name: "mosh",
        full_name: "mosh",
        stable: "1.4.0",
        installed: "1.4.0_43",
      },
    ],
    casks: [],
  });

  const result = run(root, "verify-installed", "LOCK");

  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("bat: locked 0.26.1, installed 0.27.0");
  expect(result.stderr).not.toContain("mosh");
});

test("ignores locked packages that are not installed", () => {
  const root = createFixture(lock, catalog);

  expect(run(root, "verify-installed", "LOCK")).toEqual({
    exitCode: 0,
    stdout: "",
    stderr: "",
  });
});

test("refresh records the catalog versions and keeps unreachable entries", () => {
  const root = createFixture(lock, {
    ...catalog,
    formulae: [
      { name: "bat", full_name: "bat", stable: "0.27.0" },
      { name: "mosh", full_name: "mosh", stable: "1.4.0", revision: 44 },
    ],
    untrusted: ["owner/tap/tool"],
  });

  expect(run(root, "refresh", "LOCK").exitCode).toBe(0);

  expect(
    JSON.parse(readFileSync(join(root, "homebrew.lock.json"), "utf8")),
  ).toEqual({
    formulae: { bat: "0.27.0", mosh: "1.4.0_44", "owner/tap/tool": "1.0.0" },
    casks: { orbstack: "2.2.5,21124" },
  });
});

test("rejects a lock entry that is not an exact version", () => {
  const root = createFixture(
    { formulae: {}, casks: { "wezterm@nightly": "latest" } },
    catalog,
  );

  const result = run(root, "verify-installed", "LOCK");

  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain("expected an exact version");
});
