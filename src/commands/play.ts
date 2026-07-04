import { SlashCommandBuilder } from 'discord.js';
import { runPlay } from '../discord/playFlow.js';
import type { Command } from '../types.js';

const play: Command = {
  data: new SlashCommandBuilder()
    .setName('play')
    .setDescription('Do an activity for a mood effect.')
    .addStringOption((o) =>
      o
        .setName('activity')
        .setDescription('The activity to do')
        .setRequired(true)
        .addChoices({ name: 'rest', value: 'rest' }, { name: 'socialize', value: 'socialize' }, { name: 'game', value: 'game' }),
    ),
  async execute(interaction) {
    await runPlay(interaction);
  },
};
export default play;
