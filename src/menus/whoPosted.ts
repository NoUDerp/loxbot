import { ApplicationCommandType, ContextMenuCommandBuilder, escapeMarkdown } from 'discord.js';
import { getDb } from '../db/connection.js';
import { findCharacterPost } from '../db/repositories/characterPosts.js';
import { isOwnWebhookPost } from '../discord/characterPostFlow.js';
import type { MenuCommand } from '../types.js';

/** Right-click a message → Apps → "Who posted this?": the player behind a character post, privately. */
const whoPosted: MenuCommand = {
  data: new ContextMenuCommandBuilder().setName('Who posted this?').setType(ApplicationCommandType.Message),
  async execute(interaction) {
    const post = findCharacterPost(getDb(interaction.guildId!), interaction.targetMessage.id);
    await interaction.editReply({
      content: post
        ? `<@${post.userId}>, as **${escapeMarkdown(interaction.targetMessage.author.username)}**.`
        : isOwnWebhookPost(interaction.targetMessage, interaction.client.application?.id)
          ? "That's a character post more than 180 days old: who wrote it is no longer kept."
          : "That isn't a character post.",
      allowedMentions: { parse: [] },
    });
  },
};

export default whoPosted;
