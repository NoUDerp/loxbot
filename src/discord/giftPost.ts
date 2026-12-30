/**
 * A gift others see (2026-12-21, the user: giving should be "a narrative for
 * other players to see"). /give's line is narrated as arrivals and hunts are
 * (the plain line when narration is off, or the narration fails a check), where
 * the giver is: the room's thread in a room, else the place's channel. The same
 * message pings the recipient, and only them. A credit gift's line never has
 * the amount: the narrator isn't told it, and a number it adds posts the plain
 * line instead. A name on the blocklist: nothing is posted, as with `/do`.
 * What changed goes on top in bold (`summarize`), alone when the plain line
 * stands in.
 */
import type { Client } from 'discord.js';
import { plainName } from '../ai/do/visible.js';
import { namesShown } from '../lib/plainName.js';
import { profileTextProblem } from '../ai/safety/blocklist.js';
import { summarize } from '../lib/changeSummary.js';
import { stillIn } from '../world/roomPresence.js';
import type { Db } from '../types.js';
import { sendNarration } from './aiIdentity.js';
import { narratedOrStatic, postNarrated } from './narratedLine.js';

/** "Kestrel gives Ore to Vael." as /do's gift words it. */
export const itemGiftLine = (giver: string, what: string, recipient: string) => `${giver} gives ${what} to ${recipient}.`;
/** No amount, ever. */
export const creditGiftLine = (giver: string, recipient: string) => `${giver} hands some credits to ${recipient}.`;

export interface GiftPost {
  /** Where it's posted: the room's thread in a room, else the place's channel. */
  channelId: string;
  /** The place, for the narrator's setting (a thread isn't a place). */
  locationId: string;
  giver: string;
  recipient: string;
  /** What was given; none for credits. */
  item?: string;
  actorId: string;
  recipientId: string;
}

const lineOf = (g: GiftPost, name: (s: string) => string = (s) => s) =>
  g.item === undefined ? creditGiftLine(name(g.giver), name(g.recipient)) : itemGiftLine(name(g.giver), name(g.item), name(g.recipient));

/** Posts the gift's line. Never throws; nothing if the channel can't be sent to. */
export async function postGift(client: Client, db: Db, g: GiftPost, resolve: typeof narratedOrStatic = narratedOrStatic): Promise<void> {
  try {
    const keep = g.item === undefined ? [g.giver, g.recipient] : [g.giver, g.item, g.recipient];
    if (keep.some((k) => profileTextProblem(db, k))) return;
    const channel = (await client.channels.fetch(g.channelId).catch(() => null)) as { isSendable?: () => boolean; send(o: never): Promise<unknown> } | null;
    if (!channel || typeof channel.isSendable !== 'function' || !channel.isSendable()) return;
    // The narrator reads the names as they are; the plain line, when posted, has them escaped, and so do the names
    // inside the narrator's own line (review, 2026-12-30), as movement and weather lines.
    const canonical = `*${lineOf(g)}*`;
    const fallback = `*${lineOf(g, plainName)}*`;
    // What changed, on top (2026-12-21). /give hands over one at a time.
    const summary = g.item === undefined ? summarize.giveCredits(g.giver, g.recipient) : summarize.giveItem(g.giver, g.recipient, 1, g.item);
    await postNarrated(
      db, g.channelId, canonical, { kind: 'gift', keep, actorId: g.actorId, with: [g.recipientId], sceneChannel: g.channelId },
      // Pinged only if still there when it posts (review): a mention in a private room's thread can add
      // someone whose key was taken while the narrator wrote.
      async (text) => {
        const plain = text === canonical;
        await sendNarration(channel, db, plain ? fallback : namesShown(text, keep), { ...(stillIn(db, g.recipientId, g.channelId) ? { ping: g.recipientId } : {}), summary });
      },
      (d, _channel, c, hint) => resolve(d, g.locationId, c, hint),
    );
  } catch (err) {
    console.warn('Gift line not posted:', err);
  }
}
