// src/commands/accuse.ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { accuse } from '../world/law.js';
import { setMemberWantedRole } from '../discord/wantedRole.js';
import type { Command } from '../types.js';

const accuseCmd: Command = {
  data: new SlashCommandBuilder()
    .setName('accuse')
    .setDescription('Accuse a character present with you of a crime.')
    .addUserOption((o) => o.setName('player').setDescription('Whom do you accuse?').setRequired(true)),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const target = interaction.options.getUser('player', true);
    const res = accuse(db, interaction.user.id, target.id, Date.now());
    if (res.ok && interaction.guild) await setMemberWantedRole(interaction.guild, db, target.id, true);
    await interaction.reply({
      content: res.ok ? `You accuse ${target}. They are now WANTED.` : `Cannot accuse: ${res.reason}`,
      ephemeral: !res.ok,
    });
  },
};
export default accuseCmd;
