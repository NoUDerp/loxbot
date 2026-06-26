import { SlashCommandBuilder } from 'discord.js';
import type { Command } from '../types.js';

const ping: Command = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check that the bot is alive and see its latency.'),
  ephemeral: false,
  async execute(interaction) {
    const sent = await interaction.editReply({ content: 'Pinging…' });
    const roundtrip = sent.createdTimestamp - interaction.createdTimestamp;
    await interaction.editReply(
      `🏓 Pong! Roundtrip: ${roundtrip}ms · WebSocket: ${interaction.client.ws.ping}ms`,
    );
  },
};

export default ping;
