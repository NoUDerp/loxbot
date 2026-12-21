/**
 * A gift others see (2026-12-21, the user: giving should be "a narrative for
 * other players to see"). /give's line is narrated as arrivals and hunts are
 * (the plain line when narration is off, or the narration fails a check), where
 * the giver is: the room's thread in a room, else the place's channel. The same
 * message pings the recipient, and only them. A credit gift's line never has
 * the amount: the narrator isn't told it, and a number it adds posts the plain
 * line instead. A name on the blocklist: nothing is posted, as with `/do`.
 */
import { escapeMarkdown, type Client } from 'discord.js';
import { profileTextProblem } from '../ai/safety/blocklist.js';
import type { Db } from '../types.js';
import { sendNarration } from './aiIdentity.js';
import { narratedOrStatic, postNarrated } from './narratedLine.js';

/** "Kestrel gives Ore to Vael." as /do's gift words it. */
export const itemGiftLine = (giver: string, what: string, recipient: string) => `${giver} gives ${what} to ${recipient}.`;
/** No amount, ever. */
export const creditGiftLine = (giver: string, recipient: string) => `${giver} hands some credits to ${recipient}.`;

/** A name as plain text: no bold, no link (as the seen-act lines). */
const plain = (name: string): string => escapeMarkdown(name).replace(/\[/g, '\\[');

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
    // The narrator reads the names as they are; the plain line, when posted, has them escaped.
    const canonical = `*${lineOf(g)}*`;
    const fallback = `*${lineOf(g, plain)}*`;
    await postNarrated(
      db, g.channelId, canonical, { kind: 'gift', keep, actorId: g.actorId, with: [g.recipientId], sceneChannel: g.channelId },
      async (text) => { await sendNarration(channel, db, text === canonical ? fallback : text, { ping: g.recipientId }); },
      (d, _channel, c, hint) => resolve(d, g.locationId, c, hint),
    );
  } catch (err) {
    console.warn('Gift line not posted:', err);
  }
}
