import type { Client } from 'discord.js';
import type { Db, MovementDeps } from '../types.js';
import { makeVisibilityFns } from './visibility.js';
import { refreshPresence } from './presenceDisplay.js';
import { signAsAI } from './aiIdentity.js';
import { evictGuestFromRooms } from './roomThreads.js';
import { postNarrated } from './narratedLine.js';

const timers = new Map<string, NodeJS.Timeout>();

export function buildMovementDeps(client: Client, db: Db): MovementDeps {
  const { grantView, revokeView } = makeVisibilityFns(client);
  return {
    db,
    now: () => Date.now(),
    grantView,
    revokeView,
    async dmUser(userId, message) {
      const user = await client.users.fetch(userId).catch(() => null);
      await user?.send(signAsAI(db, message)).catch(() => {});
    },
    async announce(channelId, message, hint) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (!channel || !('isSendable' in channel) || !channel.isSendable()) return;
      const send = async (text: string) => { await channel.send(signAsAI(db, text)).catch(() => {}); };
      if (!hint) {
        await send(message);
        return;
      }
      await postNarrated(db, channelId, message, hint, send);
    },
    schedule(userId, delayMs, run) {
      this.cancel(userId);
      timers.set(
        userId,
        setTimeout(() => {
          timers.delete(userId);
          run();
        }, delayMs),
      );
    },
    cancel(userId) {
      const t = timers.get(userId);
      if (t) {
        clearTimeout(t);
        timers.delete(userId);
      }
    },
    async refreshPresence(locationId) {
      await refreshPresence(client, db, locationId);
    },
    async evictFromRooms(userId, locationId) {
      await evictGuestFromRooms(client, db, userId, locationId);
    },
  };
}
