import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { recordDiscovery } from '../world/discovery.js';
import { buildMapModel, renderMapText, splitForDiscord } from '../world/mapView.js';
import type { Command } from '../types.js';

const map: Command = {
  data: new SlashCommandBuilder().setName('map').setDescription('View your private map of the world.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active') {
      await interaction.editReply({ content: 'You need to /register a character first.' });
      return;
    }
    // Defensive: ensure the current location + neighbors are on the map.
    if (player.current_location_id) {
      recordDiscovery(db, userId, player.current_location_id, Date.now());
    }
    const model = buildMapModel(db, userId, Date.now());
    if (!model) {
      await interaction.editReply({ content: 'Your map could not be built right now. Please try again, or contact an admin if this persists.' });
      return;
    }
    const text = renderMapText(model);

    // Shown on the private reply (never by DM); place names never ping.
    const [first, ...rest] = splitForDiscord(text);
    await interaction.editReply({ content: first, allowedMentions: { parse: [] } });
    for (const part of rest) {
      await interaction.followUp({ content: part, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    }
  },
};

export default map;
