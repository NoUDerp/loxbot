import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { buildCharacterSheet } from '../world/character.js';
import { editDetails } from '../discord/characterForm.js';
import { characterEmbed } from '../discord/characterSheet.js';
import { narratorNote } from '../discord/profileCheck.js';
import { getWorldAiName, isCharacterPostsEnabled } from '../db/repositories/config.js';
import { getPlayer, setPostAsCharacter } from '../db/repositories/players.js';
import { postAsButton } from '../world/characterPosts.js';
import { chooseOwnLanguage, ownLanguageNote } from '../discord/languageChoice.js';
import { isNarrationEnabled } from '../ai/narration.js';
import { readsMessages } from '../lib/intents.js';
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
    // With character posts on here: the player's own switch (on unless they turned it off).
    const buttons = () => {
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(editButton);
      // Which narration language is in use: while narration runs, or just after the player chose one.
      const language = isNarrationEnabled(db) || typed !== null ? ownLanguageNote(db, interaction.user.id) : '';
      if (!isCharacterPostsEnabled(db)) return { content: language, components: [row] };
      const name = buildCharacterSheet(db, interaction.user.id)?.name ?? sheet.name;
      const b = postAsButton(name, getPlayer(db, interaction.user.id)?.post_as_character === 1, readsMessages(interaction.client));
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

    // Name, pronouns (typed freely, 2026-12-16), bio and portrait, prefilled with the sheet as it is now.
    await editDetails(btn, db, (note) => ({
      embeds: [characterEmbed(buildCharacterSheet(db, interaction.user.id)!, getWorldAiName(db), note)],
      components: [],
    }));
  },
};

export default character;
