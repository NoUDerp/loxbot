import { ChannelType, PermissionFlagsBits, type Client, type Guild } from 'discord.js';
import { getModFeedChannelId, getSafetyAiName, getWorldAiName } from '../db/repositories/config.js';
import { getPlayer } from '../db/repositories/players.js';
import type { Db } from '../types.js';

/** Best-effort: set the bot's own server nickname to the configured AI name. */
export async function syncBotNickname(guild: Guild, db: Db): Promise<void> {
  const name = getWorldAiName(db).slice(0, 32);
  const me = await guild.members.fetchMe().catch(() => null);
  if (!me) return;
  if (me.nickname === name) return;
  await me.setNickname(name).catch((err) => {
    console.warn(`Could not set bot nickname in ${guild.id}: ${err instanceof Error ? err.message : err}`);
  });
}

/** Embed footer attributing a message to the world AI voice. */
export function aiFooter(db: Db): { text: string } {
  return { text: getWorldAiName(db) };
}

/** Prefix a system message with the world AI name so it "speaks" as the AI. */
export function signAsAI(db: Db, message: string): string {
  return `**${getWorldAiName(db)}** · ${message}`;
}

/** Discord-level ping block: mentions still render as names but notify no one. */
export const NO_PINGS = { parse: [] as never[] };

/**
 * A signed message whose text an AI model may have written. Discord itself is
 * told to ping nobody, so a model that was talked into writing @everyone or a
 * user mention can't notify anyone, whatever the text checks let through.
 */
export function aiWrittenMessage(db: Db, text: string): { content: string; allowedMentions: typeof NO_PINGS } {
  return { content: signAsAI(db, text), allowedMentions: NO_PINGS };
}

/** The colour of the bar down the left of a narration card. */
export const NARRATION_COLOR = 0x9b87f5;

const SUBTEXT = '\n-# ';

/** A narration card: what Discord gets for an embed. */
export interface NarrationCard {
  color: number;
  author: { name: string };
  description: string;
  footer?: { text: string };
}

/**
 * A narrated line, as a card that stands apart from players' chat
 * (2026-12-17): a coloured bar, the narrator's name on top, the line inside, and
 * a `/do`'s subtext line ("Victory · 2 hide") as the card's small footer. A
 * mention in a card never notifies, and Discord is told to ping nobody anyway.
 * `embed` false (no Embed Links in that channel): the signed line instead.
 */
export function narrationMessage(db: Db, text: string, embed = true):
  | { embeds: NarrationCard[]; allowedMentions: typeof NO_PINGS }
  | ReturnType<typeof aiWrittenMessage> {
  if (!embed) return aiWrittenMessage(db, text);
  const cut = text.lastIndexOf(SUBTEXT);
  const card: NarrationCard = cut === -1
    ? { color: NARRATION_COLOR, author: { name: getWorldAiName(db) }, description: text }
    : { color: NARRATION_COLOR, author: { name: getWorldAiName(db) }, description: text.slice(0, cut), footer: { text: text.slice(cut + SUBTEXT.length) } };
  return { embeds: [card], allowedMentions: NO_PINGS };
}

/**
 * Whether the bot may embed links in this channel, which a card needs (without
 * it Discord drops the embed). Unknown — no cached member or no permissions —
 * counts as yes: the invite asks for Embed Links.
 */
export function canEmbed(channel: unknown): boolean {
  const c = channel as {
    guild?: { members?: { me?: unknown } };
    permissionsFor?: (member: never) => { has(bit: bigint): boolean } | null;
  };
  const me = c.guild?.members?.me;
  if (!me || typeof c.permissionsFor !== 'function') return true;
  return c.permissionsFor(me as never)?.has(PermissionFlagsBits.EmbedLinks) ?? true;
}

/** Sign a mod-feed line as the private watcher voice (The Safety). */
export function formatModFeed(db: Db, text: string): string {
  return `**${getSafetyAiName(db)}** · ${text}`;
}

/** "Vael (<@id>)" — character name for context, mention so admins can click through. */
export function feedWho(db: Db, userId: string): string {
  const name = getPlayer(db, userId)?.character_name;
  return name ? `${name} (<@${userId}>)` : `<@${userId}>`;
}

/** " at <#channel>" for a known location, or "" when there isn't one. */
export function feedWhere(locationId: string | null | undefined): string {
  return locationId ? ` at <#${locationId}>` : '';
}

/**
 * Anonymous watcher: mirror a flagged event into the private mod-feed channel.
 * No-op until `mod_feed_channel_id` is set. Mentions render but never ping, so
 * logging a player doesn't notify them.
 */
export async function postModFeed(client: Client, db: Db, text: string): Promise<void> {
  const channelId = getModFeedChannelId(db);
  if (!channelId) return;
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (channel && channel.type === ChannelType.GuildText) {
    await channel.send({ content: formatModFeed(db, text), allowedMentions: NO_PINGS }).catch(() => {});
  }
}
