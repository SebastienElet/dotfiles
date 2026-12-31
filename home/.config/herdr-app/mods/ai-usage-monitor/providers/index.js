/**
 * Multi-provider registry for AI Usage Monitor.
 *
 * Normalized UsageSnapshot returned by provider.fetch({ exec, home, readTextFile, machine }):
 * {
 *   providerId: string,
 *   machine: string | null,
 *   account?: {
 *     id?: string | null,
 *     email?: string | null,
 *     label?: string | null,
 *     plan?: string | null,
 *     orgName?: string | null,
 *   } | null,
 *   fetchedAt: number,            // Unix ms
 *   lowestRemaining: number,      // 0..1
 *   nextResetMs: number | null,   // Earliest upcoming reset in Unix ms
 *   summary: string,              // Compact badge text (e.g. "95%")
 *   note?: string,                // Optional quota model explanation
 *   credits?: {
 *     label: string,
 *     display: string,
 *     sub?: string,
 *     remaining?: number,
 *     upgradeUrl?: string | null,
 *   } | null,
 *   groups: Array<{
 *     id: string,
 *     name: string,
 *     description?: string,
 *     lowestRemaining: number,    // 0..1
 *     buckets: Array<{
 *       id: string,
 *       name: string,
 *       window: string,           // "5h" | "daily" | "weekly" | "monthly" | "plan" | ...
 *       remainingFraction: number,// 0..1
 *       resetMs: number | null,
 *       description?: string,
 *     }>
 *   }>
 * }
 */

import { antigravityProvider } from "./antigravity.js";
import { claudeProvider } from "./claude.js";
import { grokProvider } from "./grok.js";
import { codexProvider } from "./codex.js";
import { copilotProvider } from "./copilot.js";
import { cursorProvider } from "./cursor.js";
import { opencodeProvider } from "./opencode.js";
import { openrouterProvider } from "./openrouter.js";
import { deepseekProvider } from "./deepseek.js";
import { kimiProvider } from "./kimi.js";
import { zaiProvider } from "./zai.js";
import { minimaxProvider } from "./minimax.js";
import { vercelGatewayProvider } from "./vercelGateway.js";
import { openaiApiProvider } from "./openaiApi.js";
import { ollamaProvider } from "./ollama.js";
import { lmstudioProvider } from "./lmstudio.js";

export const PROVIDERS = [
  antigravityProvider,
  claudeProvider,
  grokProvider,
  codexProvider,
  copilotProvider,
  cursorProvider,
  opencodeProvider,
  openrouterProvider,
  deepseekProvider,
  kimiProvider,
  zaiProvider,
  minimaxProvider,
  vercelGatewayProvider,
  openaiApiProvider,
  ollamaProvider,
  lmstudioProvider,
];

export function getProvider(id) {
  return PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];
}
