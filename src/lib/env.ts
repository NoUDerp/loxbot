import 'dotenv/config';
import { dirname } from 'node:path';
import { parseDailyBudget } from '../ai/spend.js';
import { parseFlagDefaultOn } from './intents.js';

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

/**
 * The narration engine, chosen on 2026-12-12 as a reversible default: the
 * cheapest engine that got all 9 comparison requests right (one sample each),
 * kept every fact, and passed the red-team gate — though it turns away more
 * ordinary requests than Haiku (docs/evals/2026-12-12-do-engines.md,
 * docs/evals/2026-12-12-red-team-2.md).
 */
export const DEFAULT_AI_MODEL = 'deepseek/deepseek-v4-flash';
/** Sent only with the default model: another model may not accept it. */
export const DEFAULT_AI_EFFORT = 'none';
const aiModel = optionalSetting('AI_MODEL');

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
  AI_MODEL: aiModel ?? DEFAULT_AI_MODEL,
  /**
   * Optional OpenRouter reasoning effort. Unset: `none` for the default model,
   * otherwise the model's own default. Supported values vary by model.
   */
  AI_REASONING_EFFORT: optionalSetting('AI_REASONING_EFFORT') ?? (aiModel ? undefined : DEFAULT_AI_EFFORT),
  /**
   * Safety classifiers that check every AI-written line before it is posted
   * (comma-separated `slug` or `slug@effort`; all must say SAFE). Blank → the
   * default pair. AI text is never posted without at least one.
   */
  AI_SAFETY_MODELS: (optionalSetting('AI_SAFETY_MODELS') ?? DEFAULT_SAFETY_MODELS).split(',').map((s) => s.trim()).filter(Boolean),
  /** Bot-wide AI spend ceiling per UTC day, in USD. Blank/invalid → 1.00; 0 turns AI off. */
  AI_DAILY_BUDGET_USD: parseDailyBudget(process.env.AI_DAILY_BUDGET_USD),
  /**
   * Characters post their players' messages (on unless false/0/no/off). Asks
   * for the Guild Messages and privileged Message Content intents: if Message
   * Content isn't switched on in the Developer Portal, Discord refuses that
   * login and the bot starts without them (loginWithFallback). A GM can turn
   * it off for a server (`/gm config character-posts`), and each player for
   * themselves.
   */
  CHARACTER_POSTS: parseFlagDefaultOn(process.env.CHARACTER_POSTS),
};
