import { MessageFlags, type ActionRowBuilder, type ButtonInteraction, type EmbedBuilder, type MessageActionRowComponentBuilder } from 'discord.js';
import { buildCharacterSheet, editCharacter } from '../world/character.js';
import type { Db } from '../types.js';
import { characterEditModal, editedFields } from './characterEdit.js';
import { checkProfileAfterSave, narratorNote } from './profileCheck.js';

/** A message showing the sheet: drawn again after a save, with the narrator's note. */
export type SheetView = (note: string | null) => { embeds: EmbedBuilder[]; components: ActionRowBuilder<MessageActionRowComponentBuilder>[] };

/**
 * The Edit Character form, from a button (`/character`'s Edit, `/profile`'s):
 * name, pronouns, bio and portrait, prefilled with the sheet as it is now,
 * saved through `editCharacter`; then `view` draws the button's message again,
 * and once more when a new bio has been screened. Each press has its own form
 * id, so a dismissed form's listener can't take a later one's submission.
 */
export async function editDetails(btn: ButtonInteraction, db: Db, view: SheetView): Promise<void> {
  const sheet = buildCharacterSheet(db, btn.user.id);
  if (!sheet) {
    await btn.reply({ content: 'You have not registered a character yet.', flags: MessageFlags.Ephemeral });
    return;
  }
  const id = `${btn.customId}:form:${btn.id}`;
  await btn.showModal(characterEditModal(sheet, id));
  const sub = await btn.awaitModalSubmit({ filter: (i) => i.user.id === btn.user.id && i.customId === id, time: 300_000 }).catch(() => null);
  if (!sub) return;
  try {
    const edited = editCharacter(db, btn.user.id, editedFields((f) => sub.fields.getTextInputValue(f)));
    if (!edited.ok) {
      await sub.reply({ content: edited.reason ?? 'Could not update your character.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!sub.isFromMessage()) throw new Error('modal submit did not originate from a message component');
    await sub.update(view(await narratorNote(db, btn.user.id)));
    // Screen a new bio now rather than at its first use, and refresh the sheet's note.
    const note = await checkProfileAfterSave(db, btn.user.id);
    if (note) await sub.editReply(view(note)).catch(() => {});
  } catch (err) {
    console.error('character edit failed', err);
    await sub.reply({ content: 'Could not update your character.', flags: MessageFlags.Ephemeral }).catch(() => {});
  }
}
