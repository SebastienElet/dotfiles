import { executable, gateFixture } from "./gate-test-support.ts";
import { join } from "node:path";
import { mkdirSync } from "node:fs";

const smokeEnvironment: Readonly<NodeJS.ProcessEnv> = {
  GITHUB_ACTIONS: "true",
};

function runSmoke(
  context: ReturnType<typeof gateFixture>,
  environment: Readonly<NodeJS.ProcessEnv> = smokeEnvironment,
): Bun.SyncSubprocess<"pipe", "pipe"> {
  return Bun.spawnSync(
    [process.execPath, join(import.meta.dir, "smoke-minimal.ts")],
    {
      cwd: context.root,
      env: {
        ...process.env,
        ...environment,
        HOME: context.home,
        PATH: context.bin,
        GATE_FIXTURE: context.root,
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
}

function smokeFixture(): ReturnType<typeof gateFixture> {
  const result = gateFixture();
  for (const location of [".local/bin", ".volta/bin"]) {
    mkdirSync(join(result.home, location), { recursive: true });
  }
  for (const command of ["agent-handoff", "arnes", "claude"]) {
    executable(join(result.home, ".local/bin"), command, "true");
  }
  for (const command of ["codex", "node", "pnpm"]) {
    executable(join(result.home, ".volta/bin"), command, "true");
  }
  executable(
    result.bin,
    "brew",
    String.raw`if [ "$1" = --prefix ]; then printf "%s\n" "$GATE_FIXTURE"; fi`,
  );
  executable(result.bin, "bun", "true");
  executable(result.bin, "tar", 'printf "%s" snapshot');
  executable(
    result.bin,
    "moon",
    'if read -r answer; then exit 32; fi\nprintf "%s\\n" "$*" >> "$GATE_FIXTURE/moon-calls"',
  );
  return result;
}

export { runSmoke, smokeFixture };
