import {
  ActionRowBuilder,
  ComponentType,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';
import { getDb } from '../db/connection.js';
import { getLocation } from '../db/repositories/locations.js';
import { getPlayer } from '../db/repositories/players.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { beginTransit } from '../world/movement.js';
import { reachableForPlayer } from '../world/prison.js';
import { aboardFlight } from '../world/transit.js';
import { cancelSession } from '../world/mining.js';
import type { Command } from '../types.js';

const move: Command = {
  data: new SlashCommandBuilder()
    .setName('move')
    .setDescription('Travel to a connected location.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const aboard = aboardFlight(db, interaction.user.id);
    if (aboard) {
      const destName = getLocation(db, aboard.route.dest_location_id)?.name ?? 'your destination';
      await interaction.editReply({ content: `You're aboard a flight to ${destName}.` });
      return;
    }
    const player = getPlayer(db, interaction.user.id);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.editReply({
        content: 'You must /register and be at a location to move.',
              });
      return;
    }
    const reachable = reachableForPlayer(db, interaction.user.id);
    if (reachable.length === 0) {
      await interaction.editReply({ content: 'There is nowhere to go from here.' });
      return;
    }

    const destSelect = new StringSelectMenuBuilder()
      .setCustomId('move:dest')
      .setPlaceholder('Where to?')
      .addOptions(reachable.map((l) => ({ label: l.name, value: l.id })));

    await interaction.editReply({
      content: 'Where to?',
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(destSelect),
      ],
    });

    const reply = await interaction.fetchReply();
    let destId: string | undefined;

    const collector = reply.createMessageComponentCollector({
      componentType: ComponentType.StringSelect,
      time: 60_000,
      filter: (i) => i.user.id === interaction.user.id,
    });

    collector.on('collect', async (i) => {
      if (i.customId === 'move:dest') destId = i.values[0];
      await i.deferUpdate();
      if (destId) collector.stop('ready');
    });

    collector.on('end', async (_collected, reason) => {
      try {
        if (reason !== 'ready' || !destId) {
          await interaction.editReply({ content: 'Move cancelled (timed out).', components: [] });
          return;
        }
        const allowed = reachableForPlayer(db, interaction.user.id).map((l) => l.id);
        if (!allowed.includes(destId)) {
          await interaction.editReply({ content: "You can't travel there.", components: [] });
          return;
        }
        // End any active harvest before departing (deposits the partial haul).
        const harvested = cancelSession(db, interaction.user.id, Date.now());
        const harvestNote = harvested && harvested.deposited > 0 ? ` You stop harvesting and pocket ${harvested.deposited}.` : '';
        const destName = getLocation(db, destId)?.name ?? 'your destination';
        const deps = buildMovementDeps(interaction.client, db);
        const result = await beginTransit(deps, interaction.user.id, destId);
        let content: string;
        if (!result.ok) content = `Cannot move: ${result.reason}`;
        else if (result.instant) content = `You arrive at ${destName}.${harvestNote}`;
        else content = `You set off for ${destName}…${harvestNote}`;
        await interaction.editReply({ content, components: [] });
      } catch {
        await interaction.editReply({ content: 'Something went wrong starting your journey.', components: [] }).catch(() => {});
      }
    });
  },
};

export default move;
