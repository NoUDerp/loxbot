import { SlashCommandBuilder } from 'discord.js';
import { runEncounter } from '../discord/encounterFlow.js';
import type { Command } from '../types.js';

const pillage: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('pillage').setDescription('Pillage a ruin at your location.'),
  async execute(interaction) {
    await runEncounter(interaction, 'ruin');
  },
};
export default pillage;
