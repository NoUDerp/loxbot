/**
 * A gift others see (2026-12-21, the user: giving should be "a narrative for
 * other players to see"). /give's line is narrated as arrivals and hunts are
 * (the plain line when narration is off, or the narration fails a check), where
 * the giver is: the room's thread in a room, else the place's channel. The same
 * message pings the recipient, and only them. A credit gift's line never has
 * the amount: the narrator isn't told it, and a number it adds posts the plain
 * line instead.
 */
import type { Client } from 'discord.js';
import type { Db } from '../types.js';
import { sendNarration } from './aiIdentity.js';
import { narratedOrStatic, postNarrated } from './narratedLine.js';

/** "Kestrel gives Ration Bar to Vael." as /do's gift words it. */
export const itemGiftLine = (giver: string, what: string, recipient: string) => `${giver} gives ${what} to ${recipient}.`;
/** No amount, ever. */
export const creditGiftLine = (giver: string, recipient: string) => `${giver} hands some credits to ${recipient}.`;

export interface GiftPost {
  /** Where it's posted: the room's thread in a room, else the place's channel. */
  channelId: string;
  /** The place, for the narrator's setting (a thread isn't a place). */
  locationId: string;
  line: string;
  /** Names the narration must keep. */
  keep: string[];
  actorId: string;
  recipientId: string;
}

/** Posts the gift's line. Never throws; nothing if the channel can't be sent to. */
export async function postGift(client: Client, db: Db, g: GiftPost, resolve: typeof narratedOrStatic = narratedOrStatic): Promise<void> {
  try {
    const channel = (await client.channels.fetch(g.channelId).catch(() => null)) as { isSendable?: () => boolean; send(o: never): Promise<unknown> } | null;
    if (!channel || typeof channel.isSendable !== 'function' || !channel.isSendable()) return;
    await postNarrated(
      db, g.channelId, `*${g.line}*`, { kind: 'gift', keep: g.keep, actorId: g.actorId, with: [g.recipientId], sceneChannel: g.channelId },
      async (text) => { await sendNarration(channel, db, text, { ping: g.recipientId }); },
      (d, _channel, canonical, hint) => resolve(d, g.locationId, canonical, hint),
    );
  } catch (err) {
    console.warn('Gift line not posted:', err);
  }
}
