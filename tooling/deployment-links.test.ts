import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  cleanupDeploymentFixtures,
  createDeploymentFixture,
  expectSuccess,
  linkTarget,
  runDeploymentHelper,
} from "./deployment-test-support.ts";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

afterEach(cleanupDeploymentFixtures);

const deploymentTimeoutMilliseconds = 15_000;
setDefaultTimeout(deploymentTimeoutMilliseconds);

test("refuses existing directories without linking inside them", () => {
  const fixture = createDeploymentFixture("existing-directory");
  const source = join(fixture.repository, "home", ".config", "fish");
  const destination = join(fixture.home, ".config", "fish");
  mkdirSync(source, { recursive: true });
  mkdirSync(destination, { recursive: true });
  utimesSync(destination, new Date("2020-01-01"), new Date("2020-01-01"));
  utimesSync(source, new Date("2021-01-01"), new Date("2021-01-01"));

  const result = runDeploymentHelper(fixture, {
    helper: "deploy-link.ts",
    arguments: [source, destination],
  });

  expect(result.exitCode).not.toBe(0);
  expect(readdirSync(destination)).toEqual([]);
});

test("refuses a destination symlink to a directory without mutating it", () => {
  const fixture = createDeploymentFixture("directory-link");
  const source = join(fixture.repository, "home", ".config", "fish");
  const destination = join(fixture.home, ".config", "fish");
  const actual = join(fixture.root, "actual");
  mkdirSync(source, { recursive: true });
  mkdirSync(join(fixture.home, ".config"), { recursive: true });
  mkdirSync(actual);
  symlinkSync(actual, destination);
  utimesSync(actual, new Date("2020-01-01"), new Date("2020-01-01"));
  utimesSync(source, new Date("2021-01-01"), new Date("2021-01-01"));

  const result = runDeploymentHelper(fixture, {
    helper: "deploy-link.ts",
    arguments: [source, destination],
  });

  expect(result.exitCode).not.toBe(0);
  expect(linkTarget(destination)).toBe(actual);
  expect(readdirSync(actual)).toEqual([]);
});

test("migrates a Git include once when the home config links to XDG", () => {
  const fixture = createDeploymentFixture("xdg-git-alias");
  const xdgConfig = join(fixture.home, ".config", "git", "config");
  const homeConfig = join(fixture.home, ".gitconfig");
  mkdirSync(join(fixture.home, ".config", "git"), { recursive: true });
  writeFileSync(
    xdgConfig,
    "[include]\n  path = ~/.gitconfig.delta\n  path = ~/.config/git/config.delta\n",
  );
  symlinkSync(xdgConfig, homeConfig);

  expectSuccess(
    runDeploymentHelper(
      fixture,
      { helper: "deploy-git-includes.ts", arguments: [] },
      {
        XDG_CONFIG_HOME: join(fixture.home, ".config"),
        GIT_CONFIG_GLOBAL: undefined,
        GIT_CONFIG: undefined,
        GIT_CONFIG_COUNT: "0",
        GIT_CONFIG_PARAMETERS: undefined,
      },
    ),
  );
  const migrated = readFileSync(xdgConfig, "utf8");
  expect(migrated).toContain("~/.config/git/config.delta");
  expect(migrated).not.toContain("~/.gitconfig.delta");
  expect(linkTarget(homeConfig)).toBe(xdgConfig);
});
