import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { inventoryText } from '../world/playerInfo.js';
import type { Command } from '../types.js';

const inventory: Command = {
  data: new SlashCommandBuilder().setName('inventory').setDescription('Show what you are carrying.'),
  async execute(interaction) {
    await interaction.editReply({ content: inventoryText(getDb(interaction.guildId!), interaction.user.id) });
  },
};

export default inventory;
