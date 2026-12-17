import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction, type Message } from 'discord.js';
import { getDb } from '../db/connection.js';
import { forgetCharacterPost, latestCharacterPosts } from '../db/repositories/characterPosts.js';
import { editWithForm } from '../discord/postActions.js';
import type { Command, Db } from '../types.js';

/** How many of a player's latest posts here to try, past ones deleted while the bot was away. */
const TRIES = 3;

/** The player's latest character post in this channel (or thread) that still exists; records of gone ones are dropped. */
async function latestPost(interaction: ChatInputCommandInteraction, db: Db): Promise<Message<true> | null> {
  const channel = interaction.channel;
  if (!channel || !('messages' in channel)) return null;
  for (const post of latestCharacterPosts(db, interaction.user.id, interaction.channelId, TRIES)) {
    const message = await channel.messages.fetch(post.messageId).catch(() => null);
    if (message?.inGuild()) return message;
    forgetCharacterPost(db, post.messageId);
  }
  return null;
}

/**
 * `/edit` (2026-12-17): the player's latest character post in this channel, in
 * the same form as the message menu's **Edit character post**. Discord's own
 * Edit doesn't work on a repost. Not deferred: the form must be the first reply.
 */
const edit: Command = {
  data: new SlashCommandBuilder()
    .setName('edit')
    .setDescription('Edit your latest character post in this channel.'),
  defer: false,
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const message = await latestPost(interaction, db);
    if (!message) {
      await interaction.reply({
        content: 'You have no character post in this channel to edit. To edit an older one, right-click or long-press it → **Apps** → **Edit character post**.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await editWithForm(interaction, db, message);
  },
};

export default edit;
