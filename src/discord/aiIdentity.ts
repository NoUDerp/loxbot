import { ChannelType, type Client, type Guild } from 'discord.js';
import { getModFeedChannelId, getWorldAiName } from '../db/repositories/config.js';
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

/**
 * Deferred anonymous-watcher seam: mirror a flagged event into the private
 * mod-feed channel if one is configured. No-op until `mod_feed_channel_id` is
 * set. Not wired to any event this phase.
 */
export async function postModFeed(client: Client, db: Db, text: string): Promise<void> {
  const channelId = getModFeedChannelId(db);
  if (!channelId) return;
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (channel && 'isSendable' in channel && channel.type === ChannelType.GuildText) {
    await channel.send(text).catch(() => {});
  }
}
