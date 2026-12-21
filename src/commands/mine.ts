import { SlashCommandBuilder } from 'discord.js';
import { runHarvest } from '../discord/harvestFlow.js';
import type { Command } from '../types.js';

const mine: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('mine').setDescription('Start mining the resources at your location.'),
  async execute(interaction) {
    await runHarvest(interaction, 'mine');
  },
};
export default mine;
