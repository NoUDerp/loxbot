import { ApplicationCommandType, ContextMenuCommandBuilder, escapeMarkdown } from 'discord.js';
import { getDb } from '../db/connection.js';
import { findCharacterPost } from '../db/repositories/characterPosts.js';
import type { MenuCommand } from '../types.js';

/** Right-click a message → Apps → "Who posted this?": the player behind a character post, privately. */
const whoPosted: MenuCommand = {
  data: new ContextMenuCommandBuilder().setName('Who posted this?').setType(ApplicationCommandType.Message),
  async execute(interaction) {
    const post = findCharacterPost(getDb(interaction.guildId!), interaction.targetMessage.id);
    await interaction.editReply({
      content: post
        ? `<@${post.userId}>, as **${escapeMarkdown(interaction.targetMessage.author.username)}**.`
        : "That isn't a character post (or it's more than 180 days old).",
      allowedMentions: { parse: [] },
    });
  },
};

export default whoPosted;
