import 'dotenv/config';
import { dirname } from 'node:path';
import { parseDailyBudget } from '../ai/spend.js';

/** Read a required environment variable, throwing a clear error if missing. */
function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing required environment variable: ${name}. ` +
        `Copy .env.sample to .env and fill it in.`,
    );
  }
  return value;
}

/**
 * Optional guild id for instant, guild-scoped command registration. Only a bare
 * numeric snowflake is honored — anything else (empty, or an unresolved
 * `${GUILD_ID}` left literal by a compose tool that doesn't interpolate) is
 * treated as unset, which falls back to global registration.
 */
function optionalSnowflake(name: string): string | undefined {
  const v = process.env[name];
  return v && /^\d+$/.test(v) ? v : undefined;
}

/**
 * An optional setting, or undefined when blank — or when it's a compose
 * placeholder some podman-compose versions pass through unexpanded
 * (`${AI_MODEL}`), which would otherwise be sent to OpenRouter as the model.
 */
function optionalSetting(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v && !v.includes('${') ? v : undefined;
}

/** Measured on 2026-12-12 (`npm run safety:eval`); see src/ai/safety/classifier.ts. */
export const DEFAULT_SAFETY_MODELS = 'google/gemini-2.5-flash-lite,openai/gpt-oss-safeguard-20b@low';

export const env = {
  DISCORD_TOKEN: required('DISCORD_TOKEN'),
  CLIENT_ID: required('CLIENT_ID'),
  GUILD_ID: optionalSnowflake('GUILD_ID'),
  /**
   * Directory holding one SQLite file per guild (data/guild-<id>.db). Falls back
   * to the directory of a legacy DATABASE_PATH if only that is set.
   */
  DATABASE_DIR:
    process.env.DATABASE_DIR ??
    (process.env.DATABASE_PATH ? dirname(process.env.DATABASE_PATH) : 'data'),
  /** Optional. Enables AI narration (via OpenRouter); without it every line stays static. */
  OPENROUTER_API_KEY: optionalSetting('OPENROUTER_API_KEY'),
  /** OpenRouter model slug for AI narration. */
  AI_MODEL: optionalSetting('AI_MODEL') ?? 'anthropic/claude-haiku-5.5',
  /** Optional OpenRouter reasoning effort; unset leaves the model's default. Supported values vary by model. */
  AI_REASONING_EFFORT: optionalSetting('AI_REASONING_EFFORT'),
  /**
   * Safety classifiers that check every AI-written line before it is posted
   * (comma-separated `slug` or `slug@effort`; all must say SAFE). Blank → the
   * default pair. AI text is never posted without at least one.
   */
  AI_SAFETY_MODELS: (optionalSetting('AI_SAFETY_MODELS') ?? DEFAULT_SAFETY_MODELS).split(',').map((s) => s.trim()).filter(Boolean),
  /** Bot-wide AI spend ceiling per UTC day, in USD. Blank/invalid → 1.00; 0 turns AI off. */
  AI_DAILY_BUDGET_USD: parseDailyBudget(process.env.AI_DAILY_BUDGET_USD),
};
