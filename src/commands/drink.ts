import { SlashCommandBuilder } from 'discord.js';
import { runConsume } from '../discord/consumeFlow.js';
import type { Command } from '../types.js';

const drink: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder()
    .setName('drink')
    .setDescription('Drink an item for a mood effect.')
    .addStringOption((o) => o.setName('item').setDescription('The item to drink').setRequired(true).setAutocomplete(true)),
  async execute(interaction) {
    await runConsume(interaction, 'drink');
  },
};
export default drink;
