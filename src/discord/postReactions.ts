import { PermissionFlagsBits, type MessageReaction, type PartialMessageReaction, type PartialUser, type User } from 'discord.js';
import { getDb } from '../db/connection.js';
import { findCharacterPost } from '../db/repositories/characterPosts.js';
import { isOwnWebhookPost } from './characterPostFlow.js';
import { deleteCharacterPost } from './postActions.js';

/**
 * ❌ on a character post deletes it (2026-12-17), as on other proxy bots:
 * Discord's own Delete doesn't work on a repost. Its author, or anyone who can
 * manage messages there; past the 180-day record, only the latter. From anyone
 * else, a ❌ is just a reaction, and it's left alone.
 */
export const DELETE_EMOJI = '❌';

export async function handleDeleteReaction(reaction: MessageReaction | PartialMessageReaction, user: User | PartialUser): Promise<void> {
  if (user.bot || user.id === reaction.client.user?.id) return;
  if (reaction.emoji.name?.replace(/\uFE0F/g, '') !== DELETE_EMOJI) return;
  try {
    if (reaction.partial) await reaction.fetch();
    if (reaction.message.partial) await reaction.message.fetch();
  } catch {
    return;
  }
  const message = reaction.message;
  if (!message.inGuild() || !isOwnWebhookPost(message, reaction.client.application?.id)) return;
  const db = getDb(message.guildId);
  const post = findCharacterPost(db, message.id);
  if (post?.userId !== user.id) {
    const member = await message.guild.members.fetch(user.id).catch(() => null);
    if (!member?.permissionsIn(message.channel).has(PermissionFlagsBits.ManageMessages)) return;
  }
  await deleteCharacterPost(db, message);
}
