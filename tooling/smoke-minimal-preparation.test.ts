import { afterEach, expect, test } from "bun:test";
import { clearGateFixtures, executable } from "./gate-test-support.ts";
import { existsSync, writeFileSync } from "node:fs";
import {
  smokeFixture as fixture,
  runSmoke,
} from "./smoke-minimal-test-support.ts";
import { join } from "node:path";

afterEach(clearGateFixtures);
const failureStatus = 31;

test("removes the runner's optional apps before installing the minimal profile", () => {
  const context = fixture();
  writeFileSync(join(context.root, "preinstalled-apps"), "outdated");
  executable(
    context.bin,
    "brew",
    'if [ "$*" = "uninstall --force --ignore-dependencies gh google-chrome" ]; then\n' +
      'test "$HOMEBREW_NO_AUTOREMOVE" = 1 || exit 32\n' +
      'test "$HOMEBREW_NO_AUTO_UPDATE" = 1 || exit 32\n' +
      '/bin/rm "$GATE_FIXTURE/preinstalled-apps"\nfi',
  );
  executable(
    context.bin,
    "moon",
    String.raw`if [ -e "$GATE_FIXTURE/preinstalled-apps" ]; then printf "%s\n" "homebrew-lock: gh: locked 2.106.0, installed 2.105.0" >&2; exit 31; fi`,
  );
  const result = runSmoke(context);
  expect(result.exitCode).toBe(0);
  expect(existsSync(join(context.root, "preinstalled-apps"))).toBe(false);
});

test("stops before installation when removing the runner's apps fails", () => {
  const context = fixture();
  executable(
    context.bin,
    "brew",
    String.raw`if [ "$1" = uninstall ]; then printf "%s\n" "cleanup failed" >&2; exit 31; fi`,
  );
  const result = runSmoke(context);
  expect(result.exitCode).toBe(failureStatus);
  expect(result.stderr.toString()).toContain("cleanup failed");
  expect(existsSync(join(context.root, "moon-calls"))).toBe(false);
});

test.each([undefined, "false"])(
  "refuses smoke preparation when GITHUB_ACTIONS is %s",
  (githubActions) => {
    const context = fixture();
    executable(context.bin, "brew", ': > "$GATE_FIXTURE/brew-called"');
    const result = runSmoke(context, { GITHUB_ACTIONS: githubActions });
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr.toString()).toContain("GitHub Actions runner");
    expect(existsSync(join(context.root, "brew-called"))).toBe(false);
    expect(existsSync(join(context.root, "moon-calls"))).toBe(false);
  },
);
