import { Client, Collection, GatewayIntentBits, Partials } from 'discord.js';
import { initDb } from './db/connection.js';
import { installGlobalHandlers } from './discord/errorReporter.js';
import { env } from './lib/env.js';
import { loadCommands } from './lib/loadCommands.js';
import { loadEvents } from './lib/loadEvents.js';
import type { BotClient } from './types.js';

async function main(): Promise<void> {
  initDb(env.DATABASE_DIR);

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessageReactions,
    ],
    // Reaction events can fire on messages not in cache (e.g. after restart).
    partials: [Partials.Message, Partials.Reaction, Partials.Channel],
  }) as BotClient;

  client.commands = new Collection();
  for (const command of await loadCommands()) {
    client.commands.set(command.data.name, command);
  }

  await loadEvents(client);
  installGlobalHandlers(client);
  await client.login(env.DISCORD_TOKEN);
}

main().catch((error) => {
  console.error('Failed to start loxbot:', error);
  process.exit(1);
});
