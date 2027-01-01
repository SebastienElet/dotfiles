import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, exec, home, run, settings, theme, window } from "herdr";

const POLL_INTERVAL_MS = 2000;
const DISK_POLL_EVERY = 15;
const EXEC_TIMEOUT_MS = 3000;
const RAIL_WIDTH_PX = 64;

const WARN_USED_PCT = 80;
const CRIT_USED_PCT = 95;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function quantizePct(fraction) {
  return Math.round(clamp(fraction, 0, 1) * 50) * 2;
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

  const swapUsedMiB = parseSwapUsedMiB(fields.get("vm.swapusage"));
  const pressureLevel = Number.parseInt(
    fields.get("kern.memorystatus_vm_pressure_level") ?? "",
    10,
  );

  return {
    swapUsedMiB,
    pressureLevel: Number.isFinite(pressureLevel) ? pressureLevel : null,
  };
}

function parseCpuIostat(stdout) {
  const samples = [];
  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    const match = rawLine.trim().match(/^(\d+)\s+(\d+)\s+(\d+)$/);
    if (!match) continue;
    const user = Number.parseInt(match[1], 10);
    const sys = Number.parseInt(match[2], 10);
    const idle = Number.parseInt(match[3], 10);
    if (
      user < 0 ||
      user > 100 ||
      sys < 0 ||
      sys > 100 ||
      idle < 0 ||
      idle > 100 ||
      user + sys + idle <= 0 ||
      user + sys + idle > 102
    ) {
      continue;
    }
    samples.push({ user, sys, idle });
  }
  if (samples.length < 2) return null;
  const latest = samples[samples.length - 1];
  return {
    user: latest.user,
    sys: latest.sys,
    usedPct: clamp(100 - latest.idle, 0, 100),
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

function parseDiskDf(stdout) {
  const lines = String(stdout ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;
  const match = lines[lines.length - 1].match(/(\d+)\s+(\d+)\s+(\d+)\s+(\d+)%/);
  if (!match) return null;
  const totalKiB = Number(match[1]);
  const availKiB = Number(match[3]);
  if (
    !Number.isFinite(totalKiB) ||
    totalKiB <= 0 ||
    !Number.isFinite(availKiB) ||
    availKiB < 0
  ) {
    return null;
  }
  const freeFraction = clamp(availKiB / totalKiB, 0, 1);
  const availGiB = availKiB / (1024 * 1024);
  return { freeFraction, availGiB };
}

function formatSwap(swapUsedMiB) {
  if (swapUsedMiB === null) return null;
  if (swapUsedMiB >= 1024) return `${(swapUsedMiB / 1024).toFixed(1)}G`;
  return `${Math.round(swapUsedMiB)}M`;
}

function levelTag(level) {
  if (level === "crit") return " · error";
  if (level === "warn") return " · alert";
  return "";
}

function evaluateCpu(cpu) {
  if (!cpu) {
    return { level: "idle", pct: 0, detail: "CPU unavailable" };
  }
  const pct = Math.round(clamp(cpu.usedPct, 0, 100));
  const level =
    pct >= CRIT_USED_PCT ? "crit" : pct >= WARN_USED_PCT ? "warn" : "ok";
  return {
    level,
    pct,
    detail: `CPU ${pct}% (${cpu.user}% user, ${cpu.sys}% sys)${levelTag(level)}`,
  };
}

function evaluateMemory(sysctl, freePct) {
  const pressureLevel = sysctl?.pressureLevel ?? null;
  const swapUsedMiB = sysctl?.swapUsedMiB ?? null;

  if (freePct === null && pressureLevel === null) {
    return { level: "idle", pct: 0, detail: "MEM unavailable" };
  }

  const usedPct = freePct !== null ? clamp(100 - freePct, 0, 100) : null;
  const usedRounded = usedPct !== null ? Math.round(usedPct) : null;

  let level = "ok";
  if (
    (pressureLevel !== null && pressureLevel >= 4) ||
    (usedRounded !== null && usedRounded >= CRIT_USED_PCT)
  ) {
    level = "crit";
  } else if (
    (pressureLevel !== null && pressureLevel >= 2) ||
    (usedRounded !== null && usedRounded >= WARN_USED_PCT)
  ) {
    level = "warn";
  }

  const usage =
    usedPct !== null
      ? usedPct / 100
      : pressureLevel >= 4
        ? 0.95
        : pressureLevel >= 2
          ? 0.8
          : 0.25;

  const parts = [];
  if (usedRounded !== null) parts.push(`MEM ${usedRounded}% used`);
  else parts.push(`MEM pressure ${level}`);
  if (pressureLevel !== null && pressureLevel >= 4) parts.push("critical pressure");
  else if (pressureLevel !== null && pressureLevel >= 2) parts.push("elevated pressure");
  const swapLabel = formatSwap(swapUsedMiB);
  if (swapLabel && swapUsedMiB > 0) parts.push(`swap ${swapLabel}`);

  return {
    level,
    pct: quantizePct(usage),
    detail: `${parts.join(", ")}${levelTag(level)}`,
  };
}

function evaluateDisk(disk) {
  if (!disk) {
    return { level: "idle", pct: 0, detail: "SSD unavailable" };
  }
  const { freeFraction, availGiB } = disk;
  const usedFraction = clamp(1 - freeFraction, 0, 1);
  const usedPct = Math.round(usedFraction * 100);
  const level =
    usedPct >= CRIT_USED_PCT ? "crit" : usedPct >= WARN_USED_PCT ? "warn" : "ok";

  const freeLabel =
    availGiB >= 10 ? `${Math.round(availGiB)}G` : `${availGiB.toFixed(1)}G`;
  return {
    level,
    pct: quantizePct(usedFraction),
    detail: `SSD ${usedPct}% used (${freeLabel} free)${levelTag(level)}`,
  };
}

function healthColor(t, level) {
  if (level === "crit" || level === "warn") return t.blocked;
  if (level === "ok") return t.muted;
  return t.border;
}

function levelStyle(t, level) {
  const color = healthColor(t, level);
  if (level === "crit") {
    return {
      bar: color,
      dot: color,
      label: color,
      icon: "error",
      pulse: true,
    };
  }
  if (level === "warn") {
    return {
      bar: color,
      dot: color,
      label: color,
      icon: "alert",
      pulse: false,
    };
  }
  return {
    bar: color,
    dot: color,
    label: t.muted,
    icon: null,
    pulse: false,
  };
}

function renderColumn(id, label, metric, t) {
  const s = levelStyle(t, metric.level);
  const indicator = s.icon
    ? svg(`mods/system-pulse/icons/${s.icon}.svg`)
        .id(`pulse-${id}-dot`)
        .size(11)
        .flex_none()
        .text_color(s.dot)
        .when(s.pulse, (el) =>
          el.loop("opacity", { from: 0.3, to: 1, period: 1400 }),
        )
    : div()
        .id(`pulse-${id}-dot`)
        .size(5)
        .flex_none()
        .rounded_full()
        .bg(s.dot);

  const track = h_flex()
    .w_full()
    .h(5)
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
          .bg(s.bar)
          .transition("width", 280),
      ),
    );

  return v_flex()
    .flex_1()
    .min_w(0)
    .gap(3)
    .child(
      h_flex()
        .items_center()
        .gap(5)
        .child(indicator)
        .child(
          div()
            .text_size(11)
            .font_medium()
            .text_color(s.label)
            .child(label),
        ),
    )
    .child(track);
}

function renderRailPill(id, metric, t) {
  const s = levelStyle(t, metric.level);
  const emptyAlert = metric.pct <= 0 && (metric.level === "warn" || metric.level === "crit");
  return h_flex()
    .id(`pulse-rail-${id}-track`)
    .w(24)
    .h(3)
    .rounded_full()
    .bg(t.border)
    .when(emptyAlert, (el) =>
      el
        .border(1)
        .border_color(s.bar)
        .when(s.pulse, (b) => b.loop("opacity", { from: 0.35, to: 1, period: 1400 })),
    )
    .overflow_hidden()
    .when(metric.pct > 0, (el) =>
      el.child(
        div()
          .id(`pulse-rail-${id}-fill`)
          .h_full()
          .w(`${metric.pct}%`)
          .rounded_full()
          .bg(s.bar)
          .when(s.pulse, (bar) =>
            bar.loop("opacity", { from: 0.35, to: 1, period: 1400 }),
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
    this.tick = 0;
    this.signature = "";
    this.cpu = { level: "idle", pct: 0, detail: "CPU sampling…" };
    this.mem = { level: "idle", pct: 0, detail: "MEM sampling…" };
    this.disk = { level: "idle", pct: 0, detail: "SSD sampling…" };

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
    const pollDisk = this.tick % DISK_POLL_EVERY === 0;
    this.tick += 1;
    cx.spawn(async (cx) => {
      try {
        const [cpuResult, sysctlResult, pressureResult, diskResult] =
          await Promise.all([
            exec("iostat", ["-d", "-C", "-n", "0", "-c", "2", "-w", "1"], {
              timeout: EXEC_TIMEOUT_MS,
            }).catch(() => null),
            exec(
              "sysctl",
              ["vm.swapusage", "kern.memorystatus_vm_pressure_level"],
              { timeout: EXEC_TIMEOUT_MS },
            ).catch(() => null),
            exec("memory_pressure", ["-Q"], { timeout: EXEC_TIMEOUT_MS }).catch(
              () => null,
            ),
            pollDisk
              ? exec("df", ["-P", "-k", home()], {
                  timeout: EXEC_TIMEOUT_MS,
                }).catch(() => null)
              : Promise.resolve(null),
          ]);

        const cpu =
          cpuResult && cpuResult.code === 0
            ? parseCpuIostat(cpuResult.stdout)
            : null;
        const sysctl =
          sysctlResult && sysctlResult.code === 0
            ? parseSysctl(sysctlResult.stdout)
            : null;
        const freePct =
          pressureResult && pressureResult.code === 0
            ? parseMemoryFreePct(pressureResult.stdout)
            : null;

        const nextCpu = evaluateCpu(cpu);
        const nextMem = evaluateMemory(sysctl, freePct);
        const nextDisk = pollDisk
          ? evaluateDisk(
              diskResult && diskResult.code === 0
                ? parseDiskDf(diskResult.stdout)
                : null,
            )
          : this.disk;
        const nextSignature = `${nextCpu.level}:${nextCpu.pct}:${nextCpu.detail}|${nextMem.level}:${nextMem.pct}:${nextMem.detail}|${nextDisk.level}:${nextDisk.pct}:${nextDisk.detail}`;

        if (nextSignature !== this.signature) {
          this.cpu = nextCpu;
          this.mem = nextMem;
          this.disk = nextDisk;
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
    const tooltip = `${this.cpu.detail} · ${this.mem.detail} · ${this.disk.detail} · Click to inspect`;
    const stop = (_e, cx) => cx.stop_propagation();

    const base = div()
      .id("system-pulse-root")
      .size_full()
      .bg(t.chrome)
      .on_size_change((size, cx) => {
        if (Math.abs(size.width - this.width) >= 2) {
          this.width = size.width;
          cx.notify();
        }
      });

    if (narrow) {
      return base.child(
        v_flex()
          .id("system-pulse-rail")
          .size_full()
          .px(6)
          .py(4)
          .items_center()
          .justify_center()
          .child(
            v_flex()
              .id("system-pulse-rail-card")
              .px(4)
              .py(4)
              .gap(4)
              .rounded(6)
              .items_center()
              .justify_center()
              .cursor_pointer()
              .hover((s) => s.bg(t.hover))
              .tooltip(tooltip)
              .on_mouse_down("left", stop)
              .on_click(() => this.openMonitor())
              .child(renderRailPill("cpu", this.cpu, t))
              .child(renderRailPill("mem", this.mem, t))
              .child(renderRailPill("ssd", this.disk, t)),
          ),
      );
    }

    return base.child(
      v_flex()
        .size_full()
        .px(10)
        .pt(2)
        .pb(8)
        .justify_center()
        .child(
          h_flex()
            .id("system-pulse-row")
            .w_full()
            .px(6)
            .py(4)
            .gap(10)
            .rounded(6)
            .items_center()
            .cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .tooltip(tooltip)
            .on_mouse_down("left", stop)
            .on_click(() => this.openMonitor())
            .child(renderColumn("cpu", "CPU", this.cpu, t))
            .child(renderColumn("mem", "MEM", this.mem, t))
            .child(renderColumn("ssd", "SSD", this.disk, t)),
        ),
    );
  }
}
