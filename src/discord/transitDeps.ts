import type { Client } from 'discord.js';
import type { Db, TransitDeps } from '../types.js';
import { makeVisibilityFns } from './visibility.js';
import { refreshPresence } from './presenceDisplay.js';
import { BOARDING_EMOJI } from '../world/transit.js';
import { sendNarration, signAsAI } from './aiIdentity.js';
import { evictGuestFromRooms } from './roomThreads.js';

export function buildTransitDeps(client: Client, db: Db): TransitDeps {
  const { grantView, revokeView } = makeVisibilityFns(client);
  return {
    db,
    now: () => Date.now(),
    grantView,
    revokeView,
    // Shuttle lines are narration (character names, never mentions): cards. Boarding stays a signed notice.
    async announce(channelId, message) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (channel && 'isSendable' in channel && channel.isSendable()) {
        await sendNarration(channel, db, message);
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
      await evictGuestFromRooms(client, db, userId, locationId);
    },
  };
}
