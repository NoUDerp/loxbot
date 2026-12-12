import type { Client } from 'discord.js';
import type { Db, MiningDeps } from '../types.js';
import { signAsAI } from './aiIdentity.js';

export function buildMiningDeps(client: Client, db: Db): MiningDeps {
  return {
    db,
    now: () => Date.now(),
    async announce(channelId, message) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (channel && 'isSendable' in channel && channel.isSendable()) {
        await channel.send(signAsAI(db, message)).catch(() => {});
      }
    },
  };
}
