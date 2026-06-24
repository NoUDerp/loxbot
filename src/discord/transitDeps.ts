import type { Client } from 'discord.js';
import type { Db, TransitDeps } from '../types.js';
import { makeVisibilityFns } from './visibility.js';
import { refreshPresence } from './presenceDisplay.js';

export function buildTransitDeps(client: Client, db: Db): TransitDeps {
  const { grantView, revokeView } = makeVisibilityFns(client);
  return {
    db,
    now: () => Date.now(),
    grantView,
    revokeView,
    async announce(channelId, message) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (channel && 'isSendable' in channel && channel.isSendable()) {
        await channel.send(message).catch(() => {});
      }
    },
    async refreshPresence(locationId) {
      await refreshPresence(client, db, locationId);
    },
  };
}
