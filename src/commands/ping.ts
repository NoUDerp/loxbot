import { SlashCommandBuilder } from 'discord.js';
import type { Command } from '../types.js';

const ping: Command = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check that the bot is alive and see its latency.'),
  async execute(interaction) {
    const sent = await interaction.reply({
      content: 'Pinging…',
      withResponse: true,
    });
    const roundtrip =
      (sent.resource?.message?.createdTimestamp ?? Date.now()) -
      interaction.createdTimestamp;
    await interaction.editReply(
      `🏓 Pong! Roundtrip: ${roundtrip}ms · WebSocket: ${interaction.client.ws.ping}ms`,
    );
  },
};

export default ping;
