import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getBalance, getPlayer } from '../db/repositories/players.js';
import type { Command } from '../types.js';

const balance: Command = {
  data: new SlashCommandBuilder().setName('balance').setDescription('Show your credit balance.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const player = getPlayer(db, interaction.user.id);
    if (!player || player.state !== 'active') {
      await interaction.reply({ content: 'You need to register a character first.', ephemeral: true });
      return;
    }
    await interaction.reply({ content: `💳 You have ${getBalance(db, interaction.user.id)} credits.`, ephemeral: true });
  },
};

export default balance;
