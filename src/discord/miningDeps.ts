import type { Client } from 'discord.js';
import type { Db, MiningDeps } from '../types.js';
import { sendNarration } from './aiIdentity.js';

export function buildMiningDeps(client: Client, db: Db): MiningDeps {
  const deps: MiningDeps = {
    db,
    now: () => Date.now(),
    // A card with its icon line, pinging the player (2026-12-28; it was a signed line @mentioning them).
    async announce(channelId, message, extras) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (channel && 'isSendable' in channel && channel.isSendable()) {
        // Not kept for story memory (review): a busy mining spot would fill it, and set off folds, with game lines.
        await sendNarration(channel, db, message, { ...(extras ?? {}), remember: false });
      }
    },
  };
  return deps;
}
