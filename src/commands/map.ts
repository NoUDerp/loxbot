import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { recordDiscovery } from '../world/discovery.js';
import { buildMapModel, renderMapText } from '../world/mapView.js';
import type { Command } from '../types.js';

const map: Command = {
  data: new SlashCommandBuilder().setName('map').setDescription('View your private map of the world.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active') {
      await interaction.reply({ content: 'You need to /register a character first.', ephemeral: true });
      return;
    }
    // Defensive: ensure the current location + neighbors are on the map.
    if (player.current_location_id) {
      recordDiscovery(db, userId, player.current_location_id, Date.now());
    }
    const model = buildMapModel(db, userId, Date.now());
    if (!model) {
      await interaction.reply({ content: 'Your map could not be built right now. Please try again, or contact an admin if this persists.', ephemeral: true });
      return;
    }
    const text = renderMapText(model);

    try {
      const user = await interaction.client.users.fetch(userId);
      await user.send(text);
      await interaction.reply({ content: '📬 Sent your map by DM.', ephemeral: true });
    } catch {
      await interaction.reply({ content: `${text}\n\n_(Your DMs are closed, so here it is.)_`, ephemeral: true });
    }
  },
};

export default map;
