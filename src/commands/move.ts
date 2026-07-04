import {
  ActionRowBuilder,
  ComponentType,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} from 'discord.js';
import { getDb } from '../db/connection.js';
import { getVehicleFareDefault } from '../db/repositories/config.js';
import { getLocation } from '../db/repositories/locations.js';
import { getPlayer } from '../db/repositories/players.js';
import { edgeAllows, getRoute } from '../db/repositories/routes.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { beginTransit } from '../world/movement.js';
import { reachableForPlayer } from '../world/prison.js';
import { aboardFlight } from '../world/transit.js';
import { cancelSession } from '../world/mining.js';
import type { Command } from '../types.js';

async function promptMethod(
  interaction: import('discord.js').ChatInputCommandInteraction,
  fare: number,
): Promise<'walk' | 'vehicle' | null> {
  const select = new StringSelectMenuBuilder()
    .setCustomId('move:method')
    .setPlaceholder('How do you travel?')
    .addOptions(
      { label: 'Walk (free)', value: 'walk' },
      { label: `Vehicle (${fare} cr)`, value: 'vehicle' },
    );
  await interaction.editReply({
    content: 'How do you travel?',
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
  });
  const reply = await interaction.fetchReply();
  return new Promise((resolve) => {
    const c = reply.createMessageComponentCollector({
      componentType: ComponentType.StringSelect,
      time: 60_000,
      filter: (i) => i.user.id === interaction.user.id,
    });
    let picked: 'walk' | 'vehicle' | null = null;
    c.on('collect', async (i) => {
      picked = i.values[0] === 'vehicle' ? 'vehicle' : 'walk';
      await i.deferUpdate();
      c.stop('ready');
    });
    c.on('end', () => resolve(picked));
  });
}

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

        // Determine travel method: default walk; offer vehicle only if the edge allows it.
        const player2 = getPlayer(db, interaction.user.id);
        const fromId = player2?.current_location_id;
        const edge = fromId ? getRoute(db, fromId, destId) : undefined;
        let method = 'walk';
        if (edgeAllows(edge, 'vehicle')) {
          const fare = edge?.vehicle_fare ?? getVehicleFareDefault(db);
          const choice = await promptMethod(interaction, fare); // 'walk' | 'vehicle' | null
          if (choice === null) {
            await interaction.editReply({ content: 'Move cancelled.', components: [] });
            return;
          }
          method = choice;
        }

        const deps = buildMovementDeps(interaction.client, db);
        const result = await beginTransit(deps, interaction.user.id, destId, method);
        let content: string;
        if (!result.ok) content = `Cannot move: ${result.reason}`;
        else if (result.instant) content = `You arrive at ${destName}.${harvestNote}`;
        else {
          const fareNote = result.fare ? ` (fare ${result.fare})` : '';
          content = `You set off for ${destName} by ${method}${fareNote}…${harvestNote}`;
        }
        await interaction.editReply({ content, components: [] });
      } catch {
        await interaction.editReply({ content: 'Something went wrong starting your journey.', components: [] }).catch(() => {});
      }
    });
  },
};

export default move;
