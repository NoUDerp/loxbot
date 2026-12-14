import { REST, Routes } from 'discord.js';
import { createHash } from 'node:crypto';
import { getConfig, setConfig } from '../db/repositories/config.js';
import { env } from '../lib/env.js';
import type { BotClient, Db } from '../types.js';

/**
 * Keep Discord's registered slash commands in sync with the bot's code on every
 * startup:
 *   - registers if the command set has CHANGED since we last registered
 *     (added / removed / edited a command, or switched guild<->global scope), or
 *   - registers if Discord currently has NO commands for the target scope
 *     (first connection ever, or they were cleared externally), and
 *   - otherwise makes no write call.
 *
 * Discord's PUT replaces the WHOLE set, so additions, edits, and removals are
 * all handled. The change signature is order-independent (commands are sorted by
 * name) so it reflects the actual set, not the order files were read. Failures
 * are logged but never thrown — the bot stays up and retries next start.
 *
 * NOTE: a new command only takes effect once the bot is (re)built/redeployed
 * with that command's code present in client.commands.
 */
export async function syncCommands(client: BotClient, db: Db): Promise<void> {
  // Sort by name so the same set always yields the same signature.
  // Slash commands and message menu commands, registered together.
  const body = [...client.commands.values(), ...(client.menus?.values() ?? [])]
    .map((c) => c.data.toJSON())
    .sort((a, b) => a.name.localeCompare(b.name));
  const scope = env.GUILD_ID ? `guild ${env.GUILD_ID}` : 'global';
  const hash = createHash('sha256')
    .update(`${scope}:${JSON.stringify(body)}`)
    .digest('hex');

  try {
    const rest = new REST().setToken(env.DISCORD_TOKEN);
    const route = env.GUILD_ID
      ? Routes.applicationGuildCommands(env.CLIENT_ID, env.GUILD_ID)
      : Routes.applicationCommands(env.CLIENT_ID);

    // Skip the write only if the set is unchanged AND Discord still has commands.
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
      `✅ Synced ${body.length} slash command(s) ${
        env.GUILD_ID ? `to ${scope} (appear instantly)` : 'globally (may take up to ~1h to appear)'
      }.`,
    );
  } catch (err) {
    console.error('Failed to register slash commands:', err);
  }
}
