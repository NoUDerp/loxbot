import { Client, Collection, Partials } from 'discord.js';
import { initDb } from './db/connection.js';
import { installGlobalHandlers } from './discord/errorReporter.js';
import { env } from './lib/env.js';
import { gatewayIntents, loginWithFallback, messageCacheOptions } from './lib/intents.js';
import { loadCommands } from './lib/loadCommands.js';
import { loadEvents } from './lib/loadEvents.js';
import { loadMenus } from './lib/loadMenus.js';
import type { BotClient } from './types.js';

/** A client with its commands, menus, events and error handlers, not yet logged in. */
async function buildClient(messages: boolean): Promise<BotClient> {
  const client = new Client({
    intents: gatewayIntents(messages),
    // Reaction events can fire on messages not in cache (e.g. after restart).
    partials: [Partials.Message, Partials.Reaction, Partials.Channel],
    ...messageCacheOptions(messages),
  }) as BotClient;

  client.commands = new Collection();
  for (const command of await loadCommands()) {
    client.commands.set(command.data.name, command);
  }
  client.menus = new Collection();
  for (const menu of await loadMenus()) client.menus.set(menu.data.name, menu);

  await loadEvents(client);
  installGlobalHandlers(client);
  return client;
}

async function main(): Promise<void> {
  initDb(env.DATABASE_DIR);
  // Character posts need the message intents; if Discord refuses them, start without.
  await loginWithFallback(env.CHARACTER_POSTS, buildClient, env.DISCORD_TOKEN);
}

main().catch((error) => {
  console.error('Failed to start loxbot:', error);
  process.exit(1);
});
