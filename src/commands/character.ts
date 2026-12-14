import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
  ModalBuilder, SlashCommandBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { getDb } from '../db/connection.js';
import { buildCharacterSheet, CHARACTER_NAME_MAX, editCharacter } from '../world/character.js';
import { characterEmbed } from '../discord/characterSheet.js';
import { checkProfileAfterSave, narratorNote } from '../discord/profileCheck.js';
import { getWorldAiName } from '../db/repositories/config.js';
import type { Command } from '../types.js';

const character: Command = {
  data: new SlashCommandBuilder().setName('character').setDescription('View and edit your character sheet.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const sheet = buildCharacterSheet(db, interaction.user.id);
    if (!sheet) {
      await interaction.editReply({ content: 'You have not registered a character yet.' });
      return;
    }

    const editButton = new ButtonBuilder()
      .setCustomId('character:edit')
      .setLabel('Edit Character')
      .setStyle(ButtonStyle.Secondary);

    await interaction.editReply({
      embeds: [characterEmbed(sheet, getWorldAiName(db), await narratorNote(db, interaction.user.id))],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(editButton)],
    });

    const msg = await interaction.fetchReply();

    let btn;
    try {
      btn = await msg.awaitMessageComponent({
        filter: (i) => i.user.id === interaction.user.id,
        componentType: ComponentType.Button,
        time: 300_000,
      });
    } catch {
      // Timed out: leave the sheet as-is.
      return;
    }

    const current = buildCharacterSheet(db, interaction.user.id);
    const modal = new ModalBuilder().setCustomId('character:edit-modal').setTitle('Edit character');
    const nameInput = new TextInputBuilder()
      .setCustomId('name')
      .setLabel('Name')
      .setStyle(TextInputStyle.Short)
      .setMaxLength(CHARACTER_NAME_MAX)
      .setRequired(true)
      .setValue(current?.name ?? sheet.name);
    const bioInput = new TextInputBuilder()
      .setCustomId('bio')
      .setLabel('Bio (the narrator may use it in public)')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(false)
      .setValue(current?.bio ?? '');
    const portraitInput = new TextInputBuilder()
      .setCustomId('portrait')
      .setLabel('Portrait image URL')
      .setStyle(TextInputStyle.Short)
      .setRequired(false)
      .setValue(current?.portraitUrl ?? '');
    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(nameInput),
      new ActionRowBuilder<TextInputBuilder>().addComponents(bioInput),
      new ActionRowBuilder<TextInputBuilder>().addComponents(portraitInput),
    );
    await btn.showModal(modal);

    let sub;
    try {
      sub = await btn.awaitModalSubmit({
        filter: (i) => i.user.id === interaction.user.id && i.customId === 'character:edit-modal',
        time: 300_000,
      });
    } catch {
      // Timed out waiting for the modal submission.
      return;
    }

    try {
      const name = sub.fields.getTextInputValue('name');
      const bio = sub.fields.getTextInputValue('bio');
      const portrait = sub.fields.getTextInputValue('portrait');

      const edited = editCharacter(db, interaction.user.id, { name, bio: bio || null, portraitUrl: portrait || null });
      if (!edited.ok) {
        await sub.reply({ content: edited.reason ?? 'Could not update your character.', flags: MessageFlags.Ephemeral });
        return;
      }

      if (!sub.isFromMessage()) throw new Error('modal submit did not originate from a message component');
      const sheetWith = (note: string | null) => characterEmbed(buildCharacterSheet(db, interaction.user.id)!, getWorldAiName(db), note);
      await sub.update({ embeds: [sheetWith(await narratorNote(db, interaction.user.id))], components: [] });
      // Screen a new bio now rather than at its first use, and refresh the sheet's note.
      const note = await checkProfileAfterSave(db, interaction.user.id);
      if (note) await sub.editReply({ embeds: [sheetWith(note)] }).catch(() => {});
    } catch (err) {
      console.error('character edit failed', err);
      await sub.reply({ content: 'Could not update your character.', flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  },
};

export default character;
