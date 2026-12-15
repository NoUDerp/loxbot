import {
  ActionRowBuilder, ApplicationCommandType, ContextMenuCommandBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { getDb } from '../db/connection.js';
import { findCharacterPost } from '../db/repositories/characterPosts.js';
import { hookForPost, postPlace } from '../discord/characterPostFlow.js';
import type { MenuCommand } from '../types.js';
import { editProblem, MAX_POST_CHARS, splitReplyHeader } from '../world/characterPosts.js';

/**
 * Right-click → Apps → "Edit character post": its author only. A form
 * prefilled with the text (a reply's first line kept out of it and put back),
 * the same checks as a new post, then the webhook edits it. Not deferred: the
 * form must be the first reply.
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
    const { header, body } = splitReplyHeader(message.content);
    const room = MAX_POST_CHARS - (header ? header.length + 1 : 0);
    // This form's own id: a dismissed earlier form's listener must not take this submission too.
    const id = `posts:edit:${message.id}:${interaction.id}`;
    const input = new TextInputBuilder().setCustomId('text').setLabel('Message').setStyle(TextInputStyle.Paragraph)
      .setMaxLength(room).setRequired(message.attachments.size === 0);
    if (body) input.setValue(body.slice(0, room));
    await interaction.showModal(new ModalBuilder().setCustomId(id).setTitle('Edit character post')
      .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input)));

    const sub = await interaction.awaitModalSubmit({ filter: (s) => s.customId === id && s.user.id === interaction.user.id, time: 15 * 60_000 }).catch(() => null);
    if (!sub) return;
    const text = sub.fields.getTextInputValue('text');
    const problem = editProblem(db, text, header, message.attachments.size);
    if (problem) {
      await sub.reply({ content: problem, flags: MessageFlags.Ephemeral });
      return;
    }
    // Finding the webhook can take a while after a restart: answer within Discord's 3 seconds first.
    await sub.deferReply({ flags: MessageFlags.Ephemeral });
    const hook = await hookForPost(message).catch(() => null);
    const edited = hook
      ? await hook.editMessage(message.id, { content: header ? `${header}\n${text}` : text, threadId: postPlace(message).threadId }).then(() => true, () => false)
      : false;
    await sub.editReply({ content: edited ? 'Edited.' : "That post can't be edited any more." });
  },
};

export default editPost;
