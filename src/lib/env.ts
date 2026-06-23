import 'dotenv/config';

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
  DATABASE_PATH: process.env.DATABASE_PATH ?? 'data/world.db',
};
