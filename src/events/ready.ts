import { Events, type Client } from 'discord.js';
import { getDb } from '../db/connection.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { reconcile } from '../world/movement.js';
import type { BotEvent } from '../lib/loadEvents.js';

const ready: BotEvent = {
  name: Events.ClientReady,
  once: true,
  async execute(...args: unknown[]) {
    const client = args[0] as Client<true>;
    console.log(`✅ Logged in as ${client.user.tag}`);
    const db = getDb();
    await reconcile(buildMovementDeps(client, db));
  },
};

export default ready;
