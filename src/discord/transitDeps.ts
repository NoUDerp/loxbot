import type { Client } from 'discord.js';
import type { Db, TransitDeps } from '../types.js';
import { makeVisibilityFns } from './visibility.js';
import { refreshPresence } from './presenceDisplay.js';
import { sendNarration } from './aiIdentity.js';
import { refreshBoard } from './departuresBoard.js';
import { evictGuestFromRooms } from './roomThreads.js';

export function buildTransitDeps(client: Client, db: Db): TransitDeps {
  const { grantView, revokeView } = makeVisibilityFns(client);
  return {
    db,
    now: () => Date.now(),
    grantView,
    revokeView,
    // Shuttle lines are narration (character names, never mentions): cards. Boarding is on the departures board.
    async announce(channelId, message, extras) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (channel && 'isSendable' in channel && channel.isSendable()) {
        await sendNarration(channel, db, message, extras ?? {});
      }
    },
    async refreshPresence(locationId) {
      await refreshPresence(client, db, locationId);
    },
    async refreshBoard(routeId, opts) {
      await refreshBoard(client, db, routeId, opts);
    },
    async evictFromRooms(userId, locationId) {
      await evictGuestFromRooms(client, db, userId, locationId);
    },
  };
}
