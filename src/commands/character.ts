import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
  ModalBuilder, SlashCommandBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { getDb } from '../db/connection.js';
import { buildCharacterSheet, CHARACTER_NAME_MAX, editCharacter } from '../world/character.js';
import { characterEmbed } from '../discord/characterSheet.js';
import { checkProfileAfterSave, narratorNote } from '../discord/profileCheck.js';
import { getWorldAiName, isCharacterPostsEnabled } from '../db/repositories/config.js';
import { getPlayer, setPostAsCharacter } from '../db/repositories/players.js';
import { postAsButton } from '../world/characterPosts.js';
import { chooseOwnLanguage, ownLanguageNote } from '../discord/languageChoice.js';
import { isNarrationEnabled } from '../ai/narration.js';
import type { Command } from '../types.js';

const character: Command = {
  data: new SlashCommandBuilder().setName('character').setDescription('View and edit your character sheet.')
    .addStringOption((o) => o.setName('language').setDescription('The language AI narration about you is written in (start typing)')
      .setAutocomplete(true).setMaxLength(40)),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const sheet = buildCharacterSheet(db, interaction.user.id);
    if (!sheet) {
      await interaction.editReply({ content: 'You have not registered a character yet.' });
      return;
    }
    // Their own narration language, if they gave one (players may choose on any server).
    const typed = interaction.options.getString('language');
    if (typed !== null) {
      const chosen = chooseOwnLanguage(db, interaction.user.id, typed);
      if (!chosen.ok) {
        await interaction.editReply({ content: chosen.note, allowedMentions: { parse: [] } });
        return;
      }
    }

    const editButton = new ButtonBuilder()
      .setCustomId('character:edit')
      .setLabel('Edit Character')
      .setStyle(ButtonStyle.Secondary);
    // With character posts on here: the player's own switch, off until they turn it on.
    const buttons = () => {
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(editButton);
      // Which narration language is in use: while narration runs, or just after the player chose one.
      const language = isNarrationEnabled(db) || typed !== null ? ownLanguageNote(db, interaction.user.id) : '';
      if (!isCharacterPostsEnabled(db)) return { content: language, components: [row] };
      const name = buildCharacterSheet(db, interaction.user.id)?.name ?? sheet.name;
      const b = postAsButton(name, getPlayer(db, interaction.user.id)?.post_as_character === 1);
      row.addComponents(new ButtonBuilder().setCustomId('character:post-as').setLabel(b.label)
        .setStyle(b.on ? ButtonStyle.Success : ButtonStyle.Secondary));
      return { content: [language, b.note].filter(Boolean).join('\n'), components: [row] };
    };

    await interaction.editReply({
      embeds: [characterEmbed(sheet, getWorldAiName(db), await narratorNote(db, interaction.user.id))],
      ...buttons(),
    });

    const msg = await interaction.fetchReply();
    const until = Date.now() + 300_000;

    let btn;
    for (;;) {
      try {
        btn = await msg.awaitMessageComponent({
          filter: (i) => i.user.id === interaction.user.id,
          componentType: ComponentType.Button,
          time: Math.max(1, until - Date.now()),
        });
      } catch {
        // Timed out: leave the sheet as-is.
        return;
      }
      if (btn.customId !== 'character:post-as') break;
      setPostAsCharacter(db, interaction.user.id, getPlayer(db, interaction.user.id)?.post_as_character !== 1);
      await btn.update(buttons());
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
      .setLabel('Portrait image URL (shown publicly)')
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
