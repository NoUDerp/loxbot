import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { balanceText } from '../world/playerInfo.js';
import type { Command } from '../types.js';

const balance: Command = {
  data: new SlashCommandBuilder().setName('balance').setDescription('Show your credit balance.'),
  async execute(interaction) {
    await interaction.editReply({ content: balanceText(getDb(interaction.guildId!), interaction.user.id) });
  },
};

export default balance;
