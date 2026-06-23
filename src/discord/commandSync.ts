import { REST, Routes } from 'discord.js';
import { createHash } from 'node:crypto';
import { getConfig, setConfig } from '../db/repositories/config.js';
import { env } from '../lib/env.js';
import type { BotClient, Db } from '../types.js';

/**
 * Register slash commands with Discord on startup — automatically, and only when
 * needed. A hash of the command definitions (plus the target scope) is stored in
 * config; if it is unchanged since the last successful registration, this is a
 * no-op, so repeated restarts make no redundant API calls. The first connection
 * (or any command change, or switching guild/global scope) triggers a register.
 *
 * Registration failures are logged but never throw — the bot stays up.
 */
export async function syncCommands(client: BotClient, db: Db): Promise<void> {
  const body = [...client.commands.values()].map((c) => c.data.toJSON());
  const scope = env.GUILD_ID ?? 'global';
  const hash = createHash('sha256')
    .update(`${scope}:${JSON.stringify(body)}`)
    .digest('hex');

  if (getConfig(db, 'commands_hash') === hash) return;

  try {
    const rest = new REST().setToken(env.DISCORD_TOKEN);
    if (env.GUILD_ID) {
      await rest.put(Routes.applicationGuildCommands(env.CLIENT_ID, env.GUILD_ID), { body });
      console.log(`✅ Registered ${body.length} command(s) to guild ${env.GUILD_ID}.`);
    } else {
      await rest.put(Routes.applicationCommands(env.CLIENT_ID), { body });
      console.log(`✅ Registered ${body.length} global command(s) (may take up to ~1h to appear).`);
    }
    setConfig(db, 'commands_hash', hash);
  } catch (err) {
    console.error('Failed to register slash commands:', err);
  }
}
