import { Client, Collection, Partials } from 'discord.js';
import { initDb } from './db/connection.js';
import { installGlobalHandlers } from './discord/errorReporter.js';
import { env } from './lib/env.js';
import { gatewayIntents, messageCacheOptions } from './lib/intents.js';
import { loadCommands } from './lib/loadCommands.js';
import { loadEvents } from './lib/loadEvents.js';
import { loadMenus } from './lib/loadMenus.js';
import type { BotClient } from './types.js';

async function main(): Promise<void> {
  initDb(env.DATABASE_DIR);

  const client = new Client({
    intents: gatewayIntents(env.CHARACTER_POSTS),
    // Reaction events can fire on messages not in cache (e.g. after restart).
    partials: [Partials.Message, Partials.Reaction, Partials.Channel],
    ...messageCacheOptions(env.CHARACTER_POSTS),
  }) as BotClient;

  client.commands = new Collection();
  for (const command of await loadCommands()) {
    client.commands.set(command.data.name, command);
  }
  client.menus = new Collection();
  for (const menu of await loadMenus()) client.menus.set(menu.data.name, menu);

  await loadEvents(client);
  installGlobalHandlers(client);
  await client.login(env.DISCORD_TOKEN);
}

main().catch((error) => {
  console.error('Failed to start loxbot:', error);
  process.exit(1);
});
