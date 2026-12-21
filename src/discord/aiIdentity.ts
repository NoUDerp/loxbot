import { ChannelType, PermissionFlagsBits, type Client, type Guild } from 'discord.js';
import { getSceneLineCount, isNarrationEnabled } from '../ai/narration.js';
import { getBotName, getModFeedChannelId, getSafetyAiName, getWorldAiName } from '../db/repositories/config.js';
import { recordSceneLine } from '../db/repositories/sceneLines.js';
import { getPlayer } from '../db/repositories/players.js';
import type { Db } from '../types.js';

/** The bot's server nickname: a GM's bot name (`/gm config bot-name`), else the narrator's name. Discord's limit is 32, counted in characters. */
export const botName = (db: Db): string => [...(getBotName(db) ?? getWorldAiName(db))].slice(0, 32).join('');

/** Best-effort: set the bot's own server nickname to `botName`. Whether it wears it now (false: Discord refused). */
export async function syncBotNickname(guild: Guild, db: Db): Promise<boolean> {
  const name = botName(db);
  const me = await guild.members.fetchMe().catch(() => null);
  if (!me) return false;
  if (me.nickname === name) return true;
  return me.setNickname(name).then(() => true, (err: unknown) => {
    console.warn(`Could not set bot nickname in ${guild.id}: ${err instanceof Error ? err.message : err}`);
    return false;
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
  description: string;
  footer?: { text: string };
}

/**
 * A narrated line, as a card that stands apart from players' chat
 * (2026-12-17): a coloured bar, the line inside, and a `/do`'s subtext line
 * ("Victory · 2 hide") as the card's small footer. No narrator's name on top:
 * the bar marks it as narration, and the bot's own name is on the post (the
 * user, 2026-12-17: "there is no need for The Curious in that"). A
 * mention in a card never notifies, and Discord is told to ping nobody anyway.
 * `embed` false (no Embed Links in that channel): the signed line instead.
 */
export function narrationMessage(db: Db, text: string, embed = true):
  | { embeds: NarrationCard[]; allowedMentions: typeof NO_PINGS }
  | ReturnType<typeof aiWrittenMessage> {
  if (!embed) return aiWrittenMessage(db, text);
  const cut = text.lastIndexOf(SUBTEXT);
  const card: NarrationCard = cut === -1
    ? { color: NARRATION_COLOR, description: text }
    : { color: NARRATION_COLOR, description: text.slice(0, cut), footer: { text: text.slice(cut + SUBTEXT.length) } };
  return { embeds: [card], allowedMentions: NO_PINGS };
}

/** What else a narrated post carries. */
export interface NarrationExtras {
  /** A gift's recipient (2026-12-21): mentioned above the card, the only one who may be pinged. */
  ping?: string;
  /**
   * What changed, at a glance (2026-12-21, `src/lib/changeSummary.ts`): code-written and already escaped, shown in
   * bold on top. Never kept for the scene so far, and never given to the narrator.
   */
  summary?: string;
  /** The post is the plain line standing in for narration: the summary alone says it (no repetition). */
  summaryOnly?: boolean;
}

/**
 * Send a narrated line: a card where the bot may embed links, else the signed
 * line; and if Discord turns the card down, the signed line after all, so a
 * line is never lost to its look (review, 2026-12-17). The sent message, or
 * null if nothing could be sent. A sent line is recorded for the scene so far
 * (2026-12-19). Never throws.
 */
export async function sendNarration<C extends { send(options: never): Promise<unknown> }>(
  channel: C,
  db: Db,
  text: string,
  opts: NarrationExtras = {},
): Promise<Awaited<ReturnType<C['send']>> | null> {
  type Sent = Awaited<ReturnType<C['send']>>;
  const send = (options: unknown) => (channel.send as (o: unknown) => Promise<Sent>).call(channel, options);
  // What changed, in bold on top (2026-12-21); alone when the plain line stands in. The scene keeps `text`.
  const shown = opts.summary ? (opts.summaryOnly ? `**${opts.summary}**` : `**${opts.summary}**\n${text}`) : text;
  // A gift's recipient (2026-12-21): mentioned above the card, the only one who may be pinged.
  const ping = opts.ping;
  const pinged = <T extends object>(m: T) => (ping ? { ...m, allowedMentions: { users: [ping] } } : m);
  if (canEmbed(channel)) {
    try {
      const card = await send(pinged({ ...narrationMessage(db, shown), ...(ping ? { content: `<@${ping}>` } : {}) }));
      rememberSceneLine(db, card, text);
      return card;
    } catch (err) {
      console.warn('Narration card refused; sending the plain line:', err);
    }
  }
  const plain = aiWrittenMessage(db, shown);
  const signed = await send(pinged(ping ? { ...plain, content: `<@${ping}> ${plain.content}` } : plain)).catch(() => null);
  if (signed) rememberSceneLine(db, signed, text);
  return signed;
}

/**
 * A visible act's line (2026-12-19): "*Vael looks around.*" in small text, sent
 * as the bot's own plain message: no card, no narrator's name (it would come
 * before the small-text mark and break it), nobody pinged, and not kept for the
 * scene so far, so glances don't fill the narrator's earlier lines. The sent
 * message, or null. Never throws.
 */
export async function sendQuietLine<C extends { send(options: never): Promise<unknown> }>(
  channel: C,
  text: string,
): Promise<Awaited<ReturnType<C['send']>> | null> {
  const content = text.split('\n').map((line) => `-# ${line}`).join('\n');
  return (channel.send as (o: unknown) => Promise<Awaited<ReturnType<C['send']>>>).call(channel, { content, allowedMentions: NO_PINGS }).catch(() => null);
}

/** What a posted narration keeps as a scene line: the line itself, without its subtext or italics. */
export function sceneLineText(text: string): string {
  const cut = text.indexOf(SUBTEXT);
  return (cut === -1 ? text : text.slice(0, cut)).trim().replace(/^\*+|\*+$/g, '').trim();
}

/** The scene so far: a posted line under the channel it went to (nothing while the setting is 0 or narration is off). Never throws. */
function rememberSceneLine(db: Db, sent: unknown, text: string): void {
  try {
    if (!sent || typeof sent !== 'object') return;
    const m = sent as { id?: unknown; channelId?: unknown };
    if (typeof m.id !== 'string' || typeof m.channelId !== 'string') return;
    if (getSceneLineCount(db) === 0 || !isNarrationEnabled(db)) return;
    const line = sceneLineText(text);
    if (line) recordSceneLine(db, { channelId: m.channelId, messageId: m.id, text: line, at: Date.now() });
  } catch (err) {
    console.warn('Scene line not recorded:', err);
  }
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
