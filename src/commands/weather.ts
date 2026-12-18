import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { weatherSummary } from '../world/playerInfo.js';
import type { Command } from '../types.js';

export { weatherSummary };

const weather: Command = {
  data: new SlashCommandBuilder().setName('weather').setDescription('Check the weather where you are.'),
  async execute(interaction) {
    const result = weatherSummary(getDb(interaction.guildId!), interaction.user.id);
    await interaction.editReply({ content: result.message });
  },
};

export default weather;
