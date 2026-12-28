/**
 * Editing and deleting a character post (a player's message the bot reposted
 * under their character), shared by the message menus, `/edit` and the ❌
 * reaction (2026-12-17). Discord's own Edit and Delete don't work on a
 * repost: it is the webhook's message, not the player's.
 */
import {
  ActionRowBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle,
  type ChatInputCommandInteraction, type Message, type MessageContextMenuCommandInteraction,
} from 'discord.js';
import { forgetCharacterPost } from '../db/repositories/characterPosts.js';
import { reviseSceneLine, sceneLineText } from '../db/repositories/sceneLines.js';
import type { Db } from '../types.js';
import { editProblem, MAX_POST_CHARS, splitReplyHeader } from '../world/characterPosts.js';
import { hookForPost, postPlace } from './characterPostFlow.js';

/** Through the webhook that wrote it, else the bot's own Manage Messages; its record goes too. */
export async function deleteCharacterPost(db: Db, message: Message<true>): Promise<void> {
  const hook = await hookForPost(message).catch(() => null);
  const viaHook = hook ? await hook.deleteMessage(message.id, postPlace(message).threadId).then(() => true, () => false) : false;
  if (!viaHook) await message.delete();
  forgetCharacterPost(db, message.id);
}

/**
 * The edit form, prefilled with the post's text (a reply's first line kept out
 * of it and put back), the same checks as a new post, then the webhook edits
 * it. The interaction must not have been answered: the form is its first reply.
 * The caller has checked that the player wrote the post.
 */
export async function editWithForm(
  interaction: ChatInputCommandInteraction | MessageContextMenuCommandInteraction,
  db: Db,
  message: Message<true>,
): Promise<void> {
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
  // Story memory (review): the narrator's line for this post takes the new text, screened again before its next use.
  if (edited) {
    try {
      const was = sceneLineText(db, message.id);
      const name = was?.includes(': ') ? was.slice(0, was.indexOf(': ')) : null;
      if (was !== null && name) reviseSceneLine(db, message.id, `${name}: ${text.trim()}`);
    } catch (err) {
      console.warn("An edited post's scene line was not updated:", err);
    }
  }
  await sub.editReply({ content: edited ? 'Edited.' : "That post can't be edited any more." });
}
