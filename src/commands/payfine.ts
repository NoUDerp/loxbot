// src/commands/payfine.ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { paidFineText, payFine } from '../world/law.js';
import { afterPayFine, discordLawSinks } from '../discord/lawEffects.js';
import type { Command } from '../types.js';

const payfine: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('payfine').setDescription('Pay off your wanted status for a lower crime.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const res = payFine(db, interaction.user.id, Date.now());
    await interaction.editReply({ content: res.ok ? paidFineText(res) : `Cannot pay fine: ${res.reason}` });
    // The wanted role and the mod feed, shared with /do (2026-12-18).
    if (res.ok) await afterPayFine(db, discordLawSinks(interaction.client, interaction.guild, db), interaction.user.id, res);
  },
};
export default payfine;
