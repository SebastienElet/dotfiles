import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, exec, run, settings, theme, window } from "herdr";

const POLL_INTERVAL_MS = 5000;
const EXEC_TIMEOUT_MS = 3000;
const RAIL_WIDTH_PX = 64;

const CPU_WARN_RATIO = 0.7;
const CPU_CRIT_RATIO = 1.0;
const CPU_FULL_RATIO = 1.25;

const MEM_WARN_FREE_PCT = 30;
const MEM_CRIT_FREE_PCT = 15;
const SWAP_WARN_MIB = 4096;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function quantizePct(fraction) {
  return Math.round(clamp(fraction, 0.04, 1) * 50) * 2;
}

function parseSwapUsedMiB(line) {
  if (!line) return null;
  const match = line.match(/used\s*=\s*([0-9]+(?:[.,][0-9]+)?)\s*([KMGTP])?/i);
  if (!match) return null;
  const amount = Number(match[1].replace(",", "."));
  if (!Number.isFinite(amount) || amount < 0) return null;
  const unit = (match[2] ?? "M").toUpperCase();
  if (unit === "K") return amount / 1024;
  if (unit === "M") return amount;
  if (unit === "G") return amount * 1024;
  if (unit === "T") return amount * 1024 * 1024;
  return amount;
}

function parseSysctl(stdout) {
  const fields = new Map();
  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    const colon = rawLine.indexOf(":");
    if (colon <= 0) continue;
    fields.set(rawLine.slice(0, colon).trim(), rawLine.slice(colon + 1).trim());
  }
  if (fields.size === 0) return null;

  const cores = Number.parseInt(fields.get("hw.ncpu") ?? "", 10);
  const loadMatch = (fields.get("vm.loadavg") ?? "").match(
    /([0-9]+(?:[.,][0-9]+)?)/,
  );
  const load1m = loadMatch ? Number(loadMatch[1].replace(",", ".")) : Number.NaN;
  const swapUsedMiB = parseSwapUsedMiB(fields.get("vm.swapusage"));
  const pressureLevel = Number.parseInt(
    fields.get("kern.memorystatus_vm_pressure_level") ?? "",
    10,
  );

  return {
    cores: Number.isFinite(cores) && cores > 0 ? cores : null,
    load1m: Number.isFinite(load1m) && load1m >= 0 ? load1m : null,
    swapUsedMiB,
    pressureLevel: Number.isFinite(pressureLevel) ? pressureLevel : null,
  };
}

function parseMemoryFreePct(stdout) {
  const match = String(stdout ?? "").match(
    /System-wide memory free percentage:\s*([0-9]+(?:[.,][0-9]+)?)%/i,
  );
  if (!match) return null;
  const value = Number(match[1].replace(",", "."));
  if (!Number.isFinite(value)) return null;
  return clamp(value, 0, 100);
}

function formatSwap(swapUsedMiB) {
  if (swapUsedMiB === null) return null;
  if (swapUsedMiB >= 1024) return `${(swapUsedMiB / 1024).toFixed(1)}G`;
  return `${Math.round(swapUsedMiB)}M`;
}

function evaluateCpu(sysctl) {
  if (!sysctl || sysctl.cores === null || sysctl.load1m === null) {
    return { level: "idle", pct: 0, detail: "CPU unavailable" };
  }
  const ratio = sysctl.load1m / sysctl.cores;
  const level =
    ratio >= CPU_CRIT_RATIO ? "crit" : ratio >= CPU_WARN_RATIO ? "warn" : "ok";
  const pct = quantizePct(ratio / CPU_FULL_RATIO);
  return {
    level,
    pct,
    detail: `CPU load ${sysctl.load1m.toFixed(1)} / ${sysctl.cores} cores`,
  };
}

function evaluateMemory(sysctl, freePct) {
  const pressureLevel = sysctl?.pressureLevel ?? null;
  const swapUsedMiB = sysctl?.swapUsedMiB ?? null;

  if (freePct === null && pressureLevel === null) {
    return { level: "idle", pct: 0, detail: "MEM unavailable" };
  }

  let level = "ok";
  if (
    (pressureLevel !== null && pressureLevel >= 4) ||
    (freePct !== null && freePct <= MEM_CRIT_FREE_PCT)
  ) {
    level = "crit";
  } else if (
    (pressureLevel !== null && pressureLevel >= 2) ||
    (freePct !== null && freePct <= MEM_WARN_FREE_PCT) ||
    (swapUsedMiB !== null && swapUsedMiB >= SWAP_WARN_MIB)
  ) {
    level = "warn";
  }

  let fraction =
    freePct !== null
      ? (100 - freePct) / 100
      : pressureLevel >= 4
        ? 0.92
        : pressureLevel >= 2
          ? 0.74
          : 0.25;
  if (level === "crit") fraction = Math.max(fraction, 0.9);
  else if (level === "warn") fraction = Math.max(fraction, 0.72);

  const parts = [];
  if (freePct !== null) parts.push(`MEM ${Math.round(100 - freePct)}% pressure`);
  else parts.push(`MEM pressure ${level}`);
  const swapLabel = formatSwap(swapUsedMiB);
  if (swapLabel && swapUsedMiB > 0) parts.push(`swap ${swapLabel}`);

  return {
    level,
    pct: quantizePct(fraction),
    detail: parts.join(", "),
  };
}

function levelColors(t, level) {
  if (level === "crit") {
    return { bar: t.blocked, label: t.blocked, pulse: true };
  }
  if (level === "warn") {
    return { bar: t.working, label: t.working, pulse: false };
  }
  if (level === "ok") {
    return { bar: t.muted, label: t.dim, pulse: false };
  }
  return { bar: t.border, label: t.dim, pulse: false };
}

function renderGauge(id, label, metric, t) {
  const colors = levelColors(t, metric.level);
  const track = h_flex()
    .flex_1()
    .min_w(0)
    .h(4)
    .rounded_full()
    .bg(t.border)
    .overflow_hidden()
    .when(metric.pct > 0, (el) =>
      el.child(
        div()
          .id(`pulse-${id}-fill`)
          .h_full()
          .w(`${metric.pct}%`)
          .rounded_full()
          .bg(colors.bar)
          .when(metric.level === "ok", (bar) => bar.opacity(0.65))
          .transition("width", 280),
      ),
    );

  return h_flex()
    .flex_1()
    .min_w(0)
    .items_center()
    .gap(6)
    .when(colors.pulse, (el) =>
      el.child(
        div()
          .id(`pulse-${id}-dot`)
          .size(5)
          .flex_none()
          .rounded_full()
          .bg(t.blocked)
          .loop("opacity", { from: 0.35, to: 1, period: 1400 }),
      ),
    )
    .child(
      div()
        .flex_none()
        .text_size(9.5)
        .font_semibold()
        .text_color(colors.label)
        .child(label),
    )
    .child(track);
}

function renderRailPill(id, metric, t) {
  const colors = levelColors(t, metric.level);
  return h_flex()
    .w(24)
    .h(3.5)
    .rounded_full()
    .bg(t.border)
    .overflow_hidden()
    .when(metric.pct > 0, (el) =>
      el.child(
        div()
          .id(`pulse-rail-${id}-fill`)
          .h_full()
          .w(`${metric.pct}%`)
          .rounded_full()
          .bg(colors.bar)
          .when(metric.level === "ok", (bar) => bar.opacity(0.65))
          .when(colors.pulse, (bar) =>
            bar.loop("opacity", { from: 0.4, to: 1, period: 1400 }),
          )
          .transition("width", 280),
      ),
    );
}

export default class SystemPulse extends View {
  init(_props, cx) {
    this.width = 268;
    this.inFlight = false;
    this.paused = false;
    this.signature = "";
    this.cpu = { level: "idle", pct: 0, detail: "CPU sampling…" };
    this.mem = { level: "idle", pct: 0, detail: "MEM sampling…" };

    if (checking()) return;

    cx.timer.every(POLL_INTERVAL_MS, (cx) => {
      if (window()?.visible === false) {
        this.paused = true;
        return;
      }
      this.paused = false;
      this.refresh(cx);
    });
    this.refresh(cx);
  }

  refresh(cx) {
    if (this.inFlight) return;
    this.inFlight = true;
    cx.spawn(async (cx) => {
      try {
        const [sysctlResult, pressureResult] = await Promise.all([
          exec(
            "sysctl",
            [
              "hw.ncpu",
              "vm.loadavg",
              "vm.swapusage",
              "kern.memorystatus_vm_pressure_level",
            ],
            { timeout: EXEC_TIMEOUT_MS },
          ).catch(() => null),
          exec("memory_pressure", ["-Q"], { timeout: EXEC_TIMEOUT_MS }).catch(
            () => null,
          ),
        ]);

        const sysctl =
          sysctlResult && sysctlResult.code === 0
            ? parseSysctl(sysctlResult.stdout)
            : null;
        const freePct =
          pressureResult && pressureResult.code === 0
            ? parseMemoryFreePct(pressureResult.stdout)
            : null;

        const nextCpu = evaluateCpu(sysctl);
        const nextMem = evaluateMemory(sysctl, freePct);
        const nextSignature = `${nextCpu.level}:${nextCpu.pct}:${nextCpu.detail}|${nextMem.level}:${nextMem.pct}:${nextMem.detail}`;

        if (nextSignature !== this.signature) {
          this.cpu = nextCpu;
          this.mem = nextMem;
          this.signature = nextSignature;
          cx.notify();
        }
      } finally {
        this.inFlight = false;
      }
    });
  }

  openMonitor() {
    try {
      run("tab.new", {
        name: "Monitor",
        argv: [
          "sh",
          "-c",
          "if command -v htop >/dev/null 2>&1; then exec htop; else exec top -o cpu; fi",
        ],
      });
    } catch {}
  }

  render(cx) {
    if (this.paused && window()?.visible !== false) {
      this.paused = false;
      this.refresh(cx);
    }

    const t = theme();
    const zoom = settings()?.zoom || 1;
    const narrow = this.width / zoom <= RAIL_WIDTH_PX;
    const tooltip = `${this.cpu.detail} · ${this.mem.detail} · Click to inspect`;
    const stop = (_e, cx) => cx.stop_propagation();

    const base = div()
      .id("system-pulse-root")
      .size_full()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(tooltip)
      .on_size_change((size, cx) => {
        if (Math.abs(size.width - this.width) >= 2) {
          this.width = size.width;
          cx.notify();
        }
      })
      .on_mouse_down("left", stop)
      .on_click(() => this.openMonitor());

    if (narrow) {
      return base.child(
        v_flex()
          .size_full()
          .items_center()
          .justify_center()
          .gap(5)
          .child(renderRailPill("cpu", this.cpu, t))
          .child(renderRailPill("mem", this.mem, t)),
      );
    }

    return base.child(
      h_flex()
        .size_full()
        .px(10)
        .items_center()
        .gap(12)
        .child(renderGauge("cpu", "CPU", this.cpu, t))
        .child(renderGauge("mem", "MEM", this.mem, t)),
    );
  }
}
