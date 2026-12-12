import 'dotenv/config';
import { dirname } from 'node:path';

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
  /** Optional. Enables AI narration; without it every line stays static. */
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || undefined,
  /** Model for AI narration. */
  AI_MODEL: process.env.AI_MODEL || 'claude-haiku-5-5',
};
