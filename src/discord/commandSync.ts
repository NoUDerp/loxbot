import { REST, Routes } from 'discord.js';
import { createHash } from 'node:crypto';
import { getConfig, setConfig } from '../db/repositories/config.js';
import { env } from '../lib/env.js';
import type { BotClient, Db } from '../types.js';

/**
 * Register slash commands with Discord on startup — automatically and
 * self-healingly:
 *   - registers if Discord currently has NO commands for the target scope
 *     (first connection ever, or commands were cleared / scope switched), and
 *   - registers if the command set has CHANGED since we last registered
 *     (a hash of the definitions is stored in config), and
 *   - otherwise makes no write call.
 *
 * It logs on every startup so it's obvious it ran. Failures are logged but never
 * throw — the bot stays up and retries on the next start.
 */
export async function syncCommands(client: BotClient, db: Db): Promise<void> {
  const body = [...client.commands.values()].map((c) => c.data.toJSON());
  const scope = env.GUILD_ID ? `guild ${env.GUILD_ID}` : 'global';
  const hash = createHash('sha256')
    .update(`${scope}:${JSON.stringify(body)}`)
    .digest('hex');

  try {
    const rest = new REST().setToken(env.DISCORD_TOKEN);
    const route = env.GUILD_ID
      ? Routes.applicationGuildCommands(env.CLIENT_ID, env.GUILD_ID)
      : Routes.applicationCommands(env.CLIENT_ID);

    // Skip the write only if we already registered this exact set AND Discord
    // still actually has commands for this scope.
    if (getConfig(db, 'commands_hash') === hash) {
      const existing = (await rest.get(route)) as unknown[];
      if (Array.isArray(existing) && existing.length > 0) {
        console.log(`Slash commands already up to date (${existing.length}, ${scope}).`);
        return;
      }
    }

    await rest.put(route, { body });
    setConfig(db, 'commands_hash', hash);
    console.log(
      `✅ Registered ${body.length} slash command(s) ${
        env.GUILD_ID ? `to ${scope} (appear instantly)` : 'globally (may take up to ~1h to appear)'
      }.`,
    );
  } catch (err) {
    console.error('Failed to register slash commands:', err);
  }
}
