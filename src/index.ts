import { Client, Collection, GatewayIntentBits } from 'discord.js';
import { env } from './lib/env.js';
import { loadCommands } from './lib/loadCommands.js';
import { loadEvents } from './lib/loadEvents.js';
import type { BotClient } from './types.js';

async function main(): Promise<void> {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
  }) as BotClient;

  client.commands = new Collection();
  for (const command of await loadCommands()) {
    client.commands.set(command.data.name, command);
  }

  await loadEvents(client);
  await client.login(env.DISCORD_TOKEN);
}

main().catch((error) => {
  console.error('Failed to start loxbot:', error);
  process.exit(1);
});
