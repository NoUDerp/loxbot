import { SlashCommandBuilder } from 'discord.js';
import { runHarvest } from '../discord/harvestFlow.js';
import type { Command } from '../types.js';

const gather: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('gather').setDescription('Start gathering the resources at your location.'),
  async execute(interaction) {
    await runHarvest(interaction, 'gather');
  },
};
export default gather;
