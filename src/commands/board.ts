import {
  ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder,
} from 'discord.js';
import { getDb } from '../db/connection.js';
import { getLocation } from '../db/repositories/locations.js';
import { getPlayer } from '../db/repositories/players.js';
import { canBoardTransit } from '../world/prison.js';
import { boardFlight, boardingFlightForRoute, routesFromHub } from '../world/transit.js';
import type { Command } from '../types.js';

const board: Command = {
  data: new SlashCommandBuilder().setName('board').setDescription('Board a departing flight from your current hub.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const player = getPlayer(db, interaction.user.id);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a departure hub to board.', ephemeral: true });
      return;
    }
    if (!canBoardTransit(db, interaction.user.id)) {
      await interaction.reply({ content: "You can't board a flight while imprisoned.", ephemeral: true });
      return;
    }
    const hub = player.current_location_id;
    const boardable = routesFromHub(db, hub).filter((r) => boardingFlightForRoute(db, r.id));
    if (boardable.length === 0) {
      await interaction.reply({ content: 'No flights are boarding here right now.', ephemeral: true });
      return;
    }
    if (boardable.length === 1) {
      const result = boardFlight(db, interaction.user.id, boardable[0].id, Date.now());
      await interaction.reply({
        content: result.ok ? 'You board the shuttle. Sit tight until departure.' : `Cannot board: ${result.reason}`,
        ephemeral: true,
      });
      return;
    }

    const select = new StringSelectMenuBuilder()
      .setCustomId('board:route')
      .setPlaceholder('Which flight?')
      .addOptions(boardable.map((r) => ({
        label: getLocation(db, r.dest_location_id)?.name ?? r.dest_location_id,
        value: r.id,
      })));
    await interaction.reply({
      content: 'Choose a flight to board:',
      ephemeral: true,
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
    });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({
      componentType: ComponentType.StringSelect, time: 60_000,
      filter: (i) => i.user.id === interaction.user.id,
    });
    collector.on('collect', async (i) => {
      collector.stop('done');
      await i.deferUpdate();
      const result = boardFlight(db, interaction.user.id, i.values[0], Date.now());
      await interaction.editReply({
        content: result.ok ? 'You board the shuttle. Sit tight until departure.' : `Cannot board: ${result.reason}`,
        components: [],
      });
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'Boarding cancelled (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default board;
