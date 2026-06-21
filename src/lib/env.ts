import 'dotenv/config';

/** Read a required environment variable, throwing a clear error if missing. */
function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing required environment variable: ${name}. ` +
        `Copy .env.example to .env and fill it in.`,
    );
  }
  return value;
}

export const env = {
  DISCORD_TOKEN: required('DISCORD_TOKEN'),
  CLIENT_ID: required('CLIENT_ID'),
  /** Optional: register commands to one guild for instant dev iteration. */
  GUILD_ID: process.env.GUILD_ID ?? undefined,
  DATABASE_PATH: process.env.DATABASE_PATH ?? 'data/world.db',
};
