import { SlashCommandBuilder } from 'discord.js';
import { runConsume } from '../discord/consumeFlow.js';
import type { Command } from '../types.js';

const eat: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder()
    .setName('eat')
    .setDescription('Eat an item for a mood effect.')
    .addStringOption((o) => o.setName('item').setDescription('The item to eat').setRequired(true).setAutocomplete(true)),
  async execute(interaction) {
    await runConsume(interaction, 'eat');
  },
};
export default eat;
