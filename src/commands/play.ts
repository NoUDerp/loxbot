import { SlashCommandBuilder } from 'discord.js';
import { runGamble } from '../discord/gambleFlow.js';
import { runPlay } from '../discord/playFlow.js';
import type { Command } from '../types.js';

const play: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder()
    .setName('play')
    .setDescription('Pass the time — or take a gamble on Orass.')
    .addSubcommand((s) => s.setName('rest').setDescription('Rest to recover energy and comfort'))
    .addSubcommand((s) => s.setName('socialize').setDescription('Socialize to lift sociability and spirits'))
    .addSubcommand((s) => s.setName('game').setDescription('Play a game to lift your spirits'))
    .addSubcommand((s) => s.setName('coinflip').setDescription('Flip a coin for credits (Orass only)')
      .addIntegerOption((o) => o.setName('bet').setDescription('Credits to wager').setRequired(true).setMinValue(1)))
    .addSubcommand((s) => s.setName('dice').setDescription('Roll for a jackpot on a 6 (Orass only)')
      .addIntegerOption((o) => o.setName('bet').setDescription('Credits to wager').setRequired(true).setMinValue(1))),
  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'coinflip' || sub === 'dice') { await runGamble(interaction, sub); return; }
    await runPlay(interaction, sub as 'rest' | 'socialize' | 'game');
  },
};
export default play;
