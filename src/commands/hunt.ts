import { SlashCommandBuilder } from 'discord.js';
import { runEncounter } from '../discord/encounterFlow.js';
import type { Command } from '../types.js';

const hunt: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('hunt').setDescription('Hunt a monster at your location.'),
  async execute(interaction) {
    await runEncounter(interaction, 'monster');
  },
};
export default hunt;
