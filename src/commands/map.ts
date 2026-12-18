import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { mapParts } from '../world/playerInfo.js';
import type { Command } from '../types.js';

const map: Command = {
  data: new SlashCommandBuilder().setName('map').setDescription('View your private map of the world.'),
  async execute(interaction) {
    // Shown on the private reply (never by DM); place names never ping.
    const [first, ...rest] = mapParts(getDb(interaction.guildId!), interaction.user.id, Date.now());
    await interaction.editReply({ content: first, allowedMentions: { parse: [] } });
    for (const part of rest) {
      await interaction.followUp({ content: part, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    }
  },
};

export default map;
