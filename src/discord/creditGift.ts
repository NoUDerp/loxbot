/**
 * Credits given (2026-12-20, the user's choice: "ping them, amount hidden"). One
 * code-written line where it happened (the room's thread in a room, else the
 * place's channel), pinging only the recipient: "@Vael, Kestrel hands you some
 * credits." The amount is never posted or narrated (a /do's typed text still
 * goes to the interpreter and the AI log); the recipient sees it by checking
 * their credits. Shared by /give credits and /do.
 */
import { escapeMarkdown, type Client } from 'discord.js';
import { profileTextProblem } from '../ai/safety/blocklist.js';
import { getPlayer } from '../db/repositories/players.js';
import type { Db } from '../types.js';

/** The line. The giver's name as written, never as formatting; a name now on the blocklist isn't shown. */
export function creditGiftLine(db: Db, giverId: string, recipientId: string): string {
  const name = getPlayer(db, giverId)?.character_name ?? '';
  const shown = name && !profileTextProblem(db, name) ? escapeMarkdown(name).replace(/\[/g, '\\[') : null;
  return `<@${recipientId}>, ${shown ?? 'someone'} hands you some credits.`;
}

/** Posts the line in `channelId`, pinging only the recipient. Whether it was sent; never throws. */
export async function postCreditGift(client: Client, db: Db, channelId: string, giverId: string, recipientId: string): Promise<boolean> {
  const channel = (await client.channels.fetch(channelId).catch(() => null)) as { isSendable?: () => boolean; send(o: unknown): Promise<unknown> } | null;
  if (!channel || typeof channel.isSendable !== 'function' || !channel.isSendable()) return false;
  const sent = await channel.send({ content: creditGiftLine(db, giverId, recipientId), allowedMentions: { users: [recipientId] } }).catch(() => null);
  return sent !== null;
}
