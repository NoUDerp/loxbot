import { ApplicationCommandType, ContextMenuCommandBuilder, PermissionFlagsBits } from 'discord.js';
import { getDb } from '../db/connection.js';
import { findCharacterPost, forgetCharacterPost } from '../db/repositories/characterPosts.js';
import { hookForPost, isOwnWebhookPost, postPlace } from '../discord/characterPostFlow.js';
import type { MenuCommand } from '../types.js';

/** Right-click → Apps → "Delete character post": its author, or anyone who can manage messages. */
const deletePost: MenuCommand = {
  data: new ContextMenuCommandBuilder().setName('Delete character post').setType(ApplicationCommandType.Message),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const message = interaction.targetMessage;
    const post = findCharacterPost(db, message.id);
    // Past the 180-day record it's still this bot's post: a moderator can delete it.
    const old = !post && isOwnWebhookPost(message, interaction.client.application?.id);
    if ((!post && !old) || !message.inGuild()) {
      await interaction.editReply({ content: "That isn't a character post." });
      return;
    }
    if (post?.userId !== interaction.user.id && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
      await interaction.editReply({ content: 'Only its author, or someone who can manage messages, can delete a character post.' });
      return;
    }
    // Through the webhook that wrote it; the bot's own Manage Messages if that fails.
    const hook = await hookForPost(message).catch(() => null);
    const viaHook = hook ? await hook.deleteMessage(message.id, postPlace(message).threadId).then(() => true, () => false) : false;
    if (!viaHook) await message.delete();
    forgetCharacterPost(db, message.id);
    await interaction.editReply({ content: 'Deleted.' });
  },
};

export default deletePost;
