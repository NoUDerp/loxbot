import { ChannelType, type Client, type Guild } from 'discord.js';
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
