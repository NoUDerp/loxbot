import { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { CHARACTER_NAME_MAX, PRONOUNS_MAX } from '../world/character.js';

/** What the form starts from: the sheet as it is. */
export type EditableSheet = { name: string; pronouns: string | null; bio: string | null; portraitUrl: string | null };

/**
 * The Edit Character form: name, pronouns, bio and portrait, prefilled.
 * Pronouns are typed freely (2026-12-16): any pronouns, or empty for none.
 */
export const characterEditModal = (current: EditableSheet, customId = 'character:edit-modal'): ModalBuilder => detailsModal(customId, 'Edit character', current);

/**
 * Orientation's form, the same questions: the pronouns box starts from the
 * menu's pick (if any), and what's typed there is final (2026-12-16).
 */
export const orientationModal = (picked?: string, customId = 'orientation:modal'): ModalBuilder =>
  detailsModal(customId, 'Character details', { name: '', pronouns: picked ?? null, bio: null, portraitUrl: null });

function detailsModal(customId: string, title: string, current: EditableSheet): ModalBuilder {
  const input = (id: string, label: string, style: TextInputStyle, value: string | null, extra: (t: TextInputBuilder) => TextInputBuilder = (t) => t) => {
    const t = extra(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(false));
    if (value) t.setValue(value);
    return new ActionRowBuilder<TextInputBuilder>().addComponents(t);
  };
  return new ModalBuilder().setCustomId(customId).setTitle(title).addComponents(
    input('name', 'Name', TextInputStyle.Short, current.name, (t) => t.setMaxLength(CHARACTER_NAME_MAX).setRequired(true)),
    input('pronouns', 'Pronouns (any you like; empty for none)', TextInputStyle.Short, current.pronouns,
      // Never below what they have: a GM's long option would otherwise keep the form from opening.
      (t) => t.setMaxLength(Math.max(PRONOUNS_MAX, current.pronouns?.length ?? 0)).setPlaceholder('e.g. they/them, she/her, he/him, xe/xem')),
    input('bio', 'Bio (the narrator may use it in public)', TextInputStyle.Paragraph, current.bio),
    input('portrait', 'Portrait image URL (shown publicly)', TextInputStyle.Short, current.portraitUrl),
  );
}

/** The form's answers as `editCharacter` fields: an empty box clears that field (empty pronouns: unspecified). */
export function editedFields(get: (customId: string) => string): { name: string; pronouns: string | null; bio: string | null; portraitUrl: string | null } {
  const text = (id: string) => get(id).trim() || null;
  return { name: get('name'), pronouns: text('pronouns'), bio: get('bio') || null, portraitUrl: get('portrait') || null };
}
