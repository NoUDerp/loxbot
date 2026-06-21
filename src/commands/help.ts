import { SlashCommandBuilder } from 'discord.js';
import type { BotClient, Command } from '../types.js';

const help: Command = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('List the commands loxbot knows.'),
  async execute(interaction) {
    const client = interaction.client as BotClient;
    const lines = client.commands
      .map((cmd) => `**/${cmd.data.name}** — ${cmd.data.description}`)
      .sort();

    await interaction.reply({
      content: ['Here is what I can do:', '', ...lines].join('\n'),
      ephemeral: true,
    });
  },
};

export default help;
