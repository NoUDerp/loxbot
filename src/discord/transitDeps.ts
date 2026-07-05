import type { Client } from 'discord.js';
import type { Db, TransitDeps } from '../types.js';
import { makeVisibilityFns } from './visibility.js';
import { refreshPresence } from './presenceDisplay.js';
import { BOARDING_EMOJI } from '../world/transit.js';
import { signAsAI } from './aiIdentity.js';
import { guestRoomsToEvict } from '../world/rooms.js';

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
        await channel.send(signAsAI(db, message)).catch(() => {});
      }
    },
    async refreshPresence(locationId) {
      await refreshPresence(client, db, locationId);
    },
    async openBoarding(channelId, message) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (!channel || !('isSendable' in channel) || !channel.isSendable()) return null;
      const sent = await channel.send(signAsAI(db, message)).catch(() => null);
      if (!sent) return null;
      await sent.react(BOARDING_EMOJI).catch(() => {});
      return sent.id;
    },
    async evictFromRooms(userId, locationId) {
      for (const threadId of guestRoomsToEvict(db, userId, locationId)) {
        const thread = await client.channels.fetch(threadId).catch(() => null);
        if (thread?.isThread()) await thread.members.remove(userId).catch(() => {});
      }
    },
  };
}
