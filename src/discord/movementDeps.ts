import type { Client } from 'discord.js';
import type { Db, MovementDeps } from '../types.js';
import { makeVisibilityFns } from './visibility.js';
import { refreshPresence } from './presenceDisplay.js';
import { sendNarration, signAsAI } from './aiIdentity.js';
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
    async announce(channelId, message, hint) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (!channel || !('isSendable' in channel) || !channel.isSendable()) return;
      if (!hint) {
        await channel.send(signAsAI(db, message)).catch(() => {});
        return;
      }
      // A hinted line is narration (AI-written or the plain line standing in): a card, pings blocked. The plain line
      // goes out with names escaped, when the hint has that version (2026-12-21).
      await postNarrated(db, channelId, message, hint, async (text) => {
        await sendNarration(channel, db, text === message && hint.plain ? hint.plain : text);
      });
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
