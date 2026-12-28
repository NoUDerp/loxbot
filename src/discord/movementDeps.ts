import type { Client } from 'discord.js';
import type { Db, MovementDeps } from '../types.js';
import { makeVisibilityFns } from './visibility.js';
import { refreshPresence } from './presenceDisplay.js';
import { sendNarration, signAsAI } from './aiIdentity.js';
import { evictGuestFromRooms } from './roomThreads.js';
import { postNarrated } from './narratedLine.js';
import { escapeNamesIn } from '../lib/plainName.js';

const timers = new Map<string, NodeJS.Timeout>();

/** The narrator's line, `*…*`, with the names it kept escaped inside the italics. */
function namesShown(text: string, names: readonly string[]): string {
  const wrapped = text.length > 1 && text.startsWith('*') && text.endsWith('*');
  return wrapped ? `*${escapeNamesIn(text.slice(1, -1), names)}*` : escapeNamesIn(text, names);
}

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
      // A hinted line is narration (AI-written or the plain line standing in): a card, pings blocked. Names show as
      // typed (2026-12-21): the plain line goes out as the hint's escaped version, and in the narrator's line each
      // name it had to keep is escaped (inside the italics it's wrapped in).
      await postNarrated(db, channelId, message, hint, async (text) => {
        const plain = text === message;
        // What changed on top (2026-12-21).
        await sendNarration(channel, db, plain ? hint.plain ?? text : namesShown(text, hint.keep ?? []), hint.summary ? { summary: hint.summary } : {});
      });
    },
    // A card never narrated by the AI (2026-12-28: a death), with its icon line and pings.
    async card(channelId, text, extras) {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (channel && 'isSendable' in channel && channel.isSendable()) await sendNarration(channel, db, text, extras);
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
