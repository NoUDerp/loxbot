import { Events, type Client } from 'discord.js';
import type { BotEvent } from '../lib/loadEvents.js';

const ready: BotEvent = {
  name: Events.ClientReady,
  once: true,
  execute(...args: unknown[]) {
    const client = args[0] as Client<true>;
    console.log(`✅ Logged in as ${client.user.tag}`);
  },
};

export default ready;
