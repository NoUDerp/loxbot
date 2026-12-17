import { ApplicationCommandType, ContextMenuCommandBuilder, MessageFlags } from 'discord.js';
import { getDb } from '../db/connection.js';
import { findCharacterPost } from '../db/repositories/characterPosts.js';
import { editWithForm } from '../discord/postActions.js';
import type { MenuCommand } from '../types.js';

/**
 * Right-click → Apps → "Edit character post": its author only. The form
 * (src/discord/postActions.ts) is shared with `/edit`. Not deferred: the form
 * must be the first reply.
 */
const editPost: MenuCommand = {
  data: new ContextMenuCommandBuilder().setName('Edit character post').setType(ApplicationCommandType.Message),
  defer: false,
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const message = interaction.targetMessage;
    const post = findCharacterPost(db, message.id);
    if (!post || post.userId !== interaction.user.id || !message.inGuild()) {
      await interaction.reply({ content: post ? 'Only its author can edit a character post.' : "That isn't a character post.", flags: MessageFlags.Ephemeral });
      return;
    }
    await editWithForm(interaction, db, message);
  },
};

export default editPost;
