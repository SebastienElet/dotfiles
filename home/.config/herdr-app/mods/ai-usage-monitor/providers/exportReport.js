import { privateSnapshot } from "./accounts.js";
// JSON and CSV report builders for local export to ~/Downloads.
// By default machine, profile and project names are replaced with numbered
// placeholders (Settings -> Privacy turns real names on). No report holds
// tokens, keys, emails or message text.
import { clampFraction, formatDuration, formatPercent, formatTokensCompact, buildActivityHeatmap } from "../format.js";
import { runPython } from "./runtime.js";

/** CSV cell, quoted as needed; a leading = + - @ tab or CR is defused so spreadsheets don't run it. */
export function csvCell(val) {
  let s = val === null || val === undefined ? "" : String(val);
  if (/^(?:[\t\r\n]|\s*[=+\-@])/.test(s) && !/^-?\d+(\.\d+)?%?$/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Stable placeholders ("machine-1", "profile-2", ...) for names, unless `redact` is off. */
export function makeNamer(redact) {
  const seen = new Map();
  return (kind, value) => {
    if (!redact || value === null || value === undefined || value === "" || value === "local") return value;
    const k = `${kind}\u0000${value}`;
    if (!seen.has(k)) {
      const n = [...seen.keys()].filter((x) => x.startsWith(`${kind}\u0000`)).length + 1;
      seen.set(k, `${kind}-${n}`);
    }
    return seen.get(k);
  };
}

export function buildJsonReport({
  liveItems,
  localTokens,
  localLlmSavings,
  incidents,
  now = Date.now(),
  redact = true,
}) {
  const name = makeNamer(redact);
  const doc = {
    namesRedacted: redact,
    generatedAt: new Date(now).toISOString(),
    providers: (liveItems || []).map(({ provider, entry, snap: raw }) => {
      const snap = redact ? privateSnapshot(raw) : raw;
      return {
        provider: provider.id,
        name: provider.name,
        profile: entry.isDefault ? "default" : name("profile", entry.label || entry.id),
        machine: name("machine", entry.machine || "local"),
        plan: snap.account?.plan || null,
        lowestRemainingPct: Math.round(clampFraction(snap.lowestRemaining) * 100),
        summary: snap.summary,
        nextResetIso: snap.nextResetMs ? new Date(snap.nextResetMs).toISOString() : null,
        incident: incidents?.[provider.id]?.indicator && incidents[provider.id].indicator !== "none"
          ? { indicator: ["minor", "major", "critical", "maintenance"].includes(incidents[provider.id].indicator) ? incidents[provider.id].indicator : "unknown", ...(redact ? {} : { description: incidents[provider.id].description }) }
          : null,
        buckets: (snap.groups || []).flatMap((g) =>
          (g.buckets || []).map((b) => ({
            group: g.name,
            window: b.window,
            name: (provider.id === "ollama" || provider.id === "lmstudio") && /^(?:loaded-|lms-)\d+$/.test(String(b.id || ""))
              ? name("model", b.name)
              : b.name,
            remainingPct: Math.round(clampFraction(b.remainingFraction) * 100),
            resetIso: b.resetMs ? new Date(b.resetMs).toISOString() : null,
          })),
        ),
      };
    }),
    localTokensRoi: localTokens
      ? {
          partial: localTokens.partial === true,
          partialReasons: localTokens.partialReasons || [],
          today: localTokens.today,
          week: localTokens.week,
          month: localTokens.month,
          topModels: (localTokens.topModels || []).map((m) => ({ ...m, model: name("model", m.model) })),
          topProjects: (localTokens.topProjects || []).map((p) => ({ ...p, name: name("project", p.name) })),
        }
      : null,
    localLlmSavings: localLlmSavings
      ? {
          partial: localLlmSavings.partial === true,
          partialReasons: localLlmSavings.partialReasons || [],
          baseline: localLlmSavings.baseline,
          today: localLlmSavings.today,
          week: localLlmSavings.week,
          month: localLlmSavings.month,
          cloudComparisonWeek: localLlmSavings.cloudComparisonWeek || [],
          openRouter: localLlmSavings.openRouter || null,
          models: (localLlmSavings.models || []).map((m) => ({
            model: name("model", m.model),
            runtime: m.runtime,
            comparedAgainst:
              redact && m.benchmark?.id === "openrouter" ? "OpenRouter" : m.benchmark?.label || null,
            openRouterRoute: m.openRouter?.id ? name("route", m.openRouter.id) : null,
            todayTokens: m.today?.tokens || 0,
            todaySavedUsd: Number(Number(m.today?.savedUsd || 0).toFixed(2)),
            weekTokens: m.week?.tokens || 0,
            weekSavedUsd: Number(Number(m.week?.savedUsd || 0).toFixed(2)),
            monthTokens: m.month?.tokens || 0,
            monthSavedUsd: Number(Number(m.month?.savedUsd || 0).toFixed(2)),
          })),
        }
      : null,
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

export function buildCsvReport({ liveItems, localTokens, localLlmSavings, now = Date.now(), redact = true }) {
  const name = makeNamer(redact);
  const rows = [
    ["section", "provider", "profile", "machine", "metric", "value", "reset_in", "notes"],
  ];

  for (const { provider, entry, snap: raw } of liveItems || []) {
    const snap = redact ? privateSnapshot(raw) : raw;
    const resetIn =
      snap.nextResetMs && snap.nextResetMs > now
        ? formatDuration(snap.nextResetMs - now)
        : "";
    const profile = entry.isDefault ? "default" : name("profile", entry.label || entry.id);
    const machine = name("machine", entry.machine || "local");
    rows.push([
      "quota",
      provider.name,
      profile,
      machine,
      "lowest_remaining",
      formatPercent(snap.lowestRemaining),
      resetIn,
      snap.account?.plan || "",
    ]);
    for (const g of snap.groups || []) {
      for (const b of g.buckets || []) {
        const bReset = b.resetMs && b.resetMs > now ? formatDuration(b.resetMs - now) : "";
        rows.push([
          "bucket",
          provider.name,
          profile,
          machine,
          `${g.name} / ${b.window}`,
          formatPercent(b.remainingFraction),
          bReset,
          "",
        ]);
      }
    }
  }

  if (localTokens) {
    rows.push([
      "roi",
      "all",
      "local",
      "local",
      "today_api_equiv_usd",
      localTokens.today?.costUsd?.toFixed(2) || "0.00",
      "",
      `${localTokens.today?.tokens || 0} tokens (${localTokens.today?.cacheHitPct || 0}% cache)`,
    ]);
    rows.push([
      "roi",
      "all",
      "local",
      "local",
      "7d_api_equiv_usd",
      localTokens.week?.costUsd?.toFixed(2) || "0.00",
      "",
      `${localTokens.week?.tokens || 0} tokens (${localTokens.week?.cacheHitPct || 0}% cache${localTokens.week?.cacheSavedUsd >= 0.01 ? `, $${localTokens.week.cacheSavedUsd.toFixed(2)} cache saved` : ""})`,
    ]);
    rows.push([
      "roi",
      "all",
      "local",
      "local",
      "mtd_api_equiv_usd",
      localTokens.month?.costUsd?.toFixed(2) || "0.00",
      "",
      `${localTokens.month?.tokens || 0} tokens`,
    ]);
    for (const m of localTokens.topModels || []) {
      rows.push(["model_7d", m.provider, "", "", name("model", m.model), Number(m.costUsd || 0).toFixed(2), "", `${m.tokens || 0} tokens`]);
    }
    for (const p of localTokens.topProjects || []) {
      rows.push(["project_7d", "", "", "", name("project", p.name), Number(p.costUsd || 0).toFixed(2), "", `${p.tokens || 0} tokens`]);
    }
  }

  if (localLlmSavings && localLlmSavings.week?.tokens > 0) {
    rows.push([
      "local_llm_savings",
      "local",
      "",
      "local",
      "week_saved_usd",
      Number(localLlmSavings.week.savedUsd || 0).toFixed(2),
      "",
      `${localLlmSavings.week.tokens} tokens (${localLlmSavings.baseline} baseline)`,
    ]);
    for (const m of localLlmSavings.models || []) {
      rows.push([
        "local_llm_model_7d",
        m.runtime,
        "",
        "local",
        name("model", m.model),
        Number(m.week?.savedUsd || 0).toFixed(2),
        "",
        `${m.week?.tokens || 0} tokens vs ${
          redact && m.benchmark?.id === "openrouter" ? "OpenRouter" : m.benchmark?.label || "cloud"
        }`,
      ]);
    }
    if (localLlmSavings.openRouter?.available) {
      rows.push([
        "local_llm_vs_openrouter_7d",
        "local",
        "",
        "local",
        "openrouter_routes",
        Number(localLlmSavings.openRouter.weekUsd || 0).toFixed(2),
        "",
        `${localLlmSavings.openRouter.pricedModels} matched OpenRouter routes`,
      ]);
    }
    for (const cmp of localLlmSavings.cloudComparisonWeek || []) {
      rows.push([
        "local_llm_vs_cloud_7d",
        "local",
        "",
        "local",
        `vs_${cmp.id}`,
        Number(cmp.savedUsd || 0).toFixed(2),
        "",
        cmp.fullLabel,
      ]);
    }
  }

  return `${rows.map((r) => r.map(csvCell).join(",")).join("\n")}\n`;
}

/**
 * Privacy-safe 7-day "Weekly Wrapped" summary suitable for pasting into notes,
 * Slack, or social posts. Never contains emails, hosts, or paths.
 */
export function buildWeeklyWrapped({
  localTokens,
  localLlmSavings,
  monthlyBudgetUsd = 0,
  now = Date.now(),
  redact = true,
}) {
  const endDate = new Date(now).toISOString().slice(0, 10);
  const startDate = new Date(now - 6 * 86400 * 1000).toISOString().slice(0, 10);
  const name = makeNamer(redact);
  const lines = [`AI Usage Monitor - Weekly Wrapped (${startDate} to ${endDate})`];

  if (localTokens && localTokens.week?.tokens > 0) {
    const w = localTokens.week;
    const cacheSavedPart = w.cacheSavedUsd >= 0.5 ? `, saved ~$${Number(w.cacheSavedUsd).toFixed(2)} via cache` : "";
    lines.push(
      `Cloud agents (7d): ${formatTokensCompact(w.tokens)} tokens across ${w.turns} turns (${w.cacheHitPct}% cache hit${cacheSavedPart})`,
    );
    lines.push(`API-equivalent value: $${Number(w.costUsd || 0).toFixed(2)} (MTD $${Number(localTokens.month?.costUsd || 0).toFixed(2)})`);
    if (monthlyBudgetUsd > 0 && localTokens.month?.costUsd > 0) {
      const mult = (localTokens.month.costUsd / monthlyBudgetUsd).toFixed(1);
      lines.push(`Subscription ROI: ${mult}x value vs $${monthlyBudgetUsd}/mo plan`);
    }
    const hm = buildActivityHeatmap(localTokens.daily, 7);
    if (hm) {
      const peak = hm.peakDay ? ` (peak $${hm.peakDay.costUsd.toFixed(2)} on ${hm.peakDay.date})` : "";
      lines.push(`Active days (7d): ${hm.activeDays}/7${peak}`);
    }
    const models = (localTokens.topModels || []).slice(0, 3);
    if (models.length > 0) {
      lines.push(`Top models: ${models.map((m) => `${name("model", m.model)} ($${Number(m.costUsd || 0).toFixed(2)})`).join(", ")}`);
    }
    if (!redact && (localTokens.topProjects || []).length > 0) {
      const repos = localTokens.topProjects.slice(0, 3);
      lines.push(`Top repos: ${repos.map((p) => `${p.name} ($${Number(p.costUsd || 0).toFixed(2)})`).join(", ")}`);
    }
  } else {
    lines.push("No local token activity recorded in the last 7 days.");
  }

  if (localLlmSavings && localLlmSavings.week?.tokens > 0) {
    lines.push(
      `Local LLMs (7d): ${formatTokensCompact(localLlmSavings.week.tokens)} tokens, ~$${Number(localLlmSavings.week.savedUsd || 0).toFixed(2)} saved vs cloud`,
    );
    if (localLlmSavings.openRouter?.available && localLlmSavings.openRouter.weekTokens > 0) {
      lines.push(
        `Same tokens on OpenRouter routes (7d): ~$${Number(localLlmSavings.openRouter.weekUsd || 0).toFixed(2)}`,
      );
    }
  }

  return lines.join("\n");
}

async function withPrivateTextFile(exec, writeTextFile, directory, content, useFile) {
  const setup = await exec("/bin/sh", [
    "-c", 'umask 077 && mkdir -p "$1" && mktemp -d "$1/.ai-usage-output.XXXXXXXX"', "--", directory,
  ], { timeout: 5000 });
  const tempDir = setup.stdout?.trim();
  const prefix = `${directory}/.ai-usage-output.`;
  if (setup.code !== 0 || !tempDir?.startsWith(prefix) || !/^[A-Za-z0-9]{8}$/.test(tempDir.slice(prefix.length))) {
    throw new Error("Could not create a private output directory");
  }

  const staging = `${tempDir}/content`;
  let failed = false;
  try {
    // The folder is 0700 (mktemp -d under umask 077), so nobody else can open
    // the file while it exists; Herdr's writer creates it (null = new file),
    // then it must be a regular file and is made 0600 before use.
    await writeTextFile(staging, content, null);
    const priv = await exec("/bin/sh", [
      "-c", '[ -f "$1" ] && [ ! -L "$1" ] && chmod 600 "$1"', "--", staging,
    ], { timeout: 5000 });
    if (priv.code !== 0) throw new Error("Could not make the output file private");
    return await useFile(staging);
  } catch (err) {
    failed = true;
    throw err;
  } finally {
    // Fails (and is reported) if anything is left behind in the private folder.
    const cleanup = await exec("/bin/sh", [
      "-c", 'rm -f -- "$1/content"; rmdir -- "$1" && [ ! -e "$1" ]', "--", tempDir,
    ], { timeout: 5000 }).catch(() => ({ code: 1 }));
    if (cleanup.code !== 0 && !failed) {
      throw new Error("Could not remove the temporary copy in the output directory");
    }
  }
}

export async function copyReportText(exec, writeTextFile, homeDir, platform, content) {
  if (!homeDir || !homeDir.startsWith("/")) throw new Error("Home directory is unavailable");
  const command = platform === "macos"
    ? 'pbcopy < "$1"'
    : 'if command -v wl-copy >/dev/null 2>&1; then wl-copy < "$1" >/dev/null 2>&1; elif command -v xclip >/dev/null 2>&1; then xclip -selection clipboard < "$1" >/dev/null 2>&1; else exit 127; fi';
  await withPrivateTextFile(exec, writeTextFile, homeDir, content, async (staging) => {
    const result = await exec("/bin/sh", ["-c", command, "--", staging], { timeout: 3000 });
    if (result.code !== 0) throw new Error("Could not copy summary");
  });
}

export async function exportReportFile(exec, writeTextFile, homeDir, format, content, now = Date.now()) {
  if (!homeDir || !homeDir.startsWith("/")) throw new Error("Home directory is unavailable");
  const stamp = new Date(now).toISOString().slice(0, 10);
  const ext = format === "csv" ? "csv" : "json";
  const directory = `${homeDir}/Downloads`;
  const filename = `ai-usage-report-${stamp}.${ext}`;
  return withPrivateTextFile(exec, writeTextFile, directory, content, async (staging) => {
    const result = await runPython(exec, null, `
import os, sys
source, target = sys.argv[1:]
os.chmod(source, 0o600)
os.replace(source, target)
`, [staging, `${directory}/${filename}`], 5000);
    if (result.code !== 0) throw new Error("Could not publish the report");
    return `~/Downloads/${filename}`;
  });
}
