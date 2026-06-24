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
import type { Command, TravelMethodTuple } from '../types.js';

const METHODS: TravelMethodTuple = ['walk', 'bike', 'vehicle'];

const move: Command = {
  data: new SlashCommandBuilder()
    .setName('move')
    .setDescription('Travel to a connected location.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const aboard = aboardFlight(db, interaction.user.id);
    if (aboard) {
      const destName = getLocation(db, aboard.route.dest_location_id)?.name ?? 'your destination';
      await interaction.reply({ content: `You're aboard a flight to ${destName}.`, ephemeral: true });
      return;
    }
    const player = getPlayer(db, interaction.user.id);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({
        content: 'You must /register and be at a location to move.',
        ephemeral: true,
      });
      return;
    }
    const reachable = reachableForPlayer(db, interaction.user.id);
    if (reachable.length === 0) {
      await interaction.reply({ content: 'There is nowhere to go from here.', ephemeral: true });
      return;
    }

    const destSelect = new StringSelectMenuBuilder()
      .setCustomId('move:dest')
      .setPlaceholder('Where to?')
      .addOptions(reachable.map((l) => ({ label: l.name, value: l.id })));
    const methodSelect = new StringSelectMenuBuilder()
      .setCustomId('move:method')
      .setPlaceholder('How?')
      .addOptions(METHODS.map((m) => ({ label: m, value: m })));

    await interaction.reply({
      content: 'Choose a destination and a travel method:',
      ephemeral: true,
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(destSelect),
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(methodSelect),
      ],
    });

    const reply = await interaction.fetchReply();
    let destId: string | undefined;
    let method: (typeof METHODS)[number] | undefined;

    const collector = reply.createMessageComponentCollector({
      componentType: ComponentType.StringSelect,
      time: 60_000,
      filter: (i) => i.user.id === interaction.user.id,
    });

    collector.on('collect', async (i) => {
      if (i.customId === 'move:dest') destId = i.values[0];
      if (i.customId === 'move:method') method = i.values[0] as typeof method;
      await i.deferUpdate();
      if (destId && method) collector.stop('ready');
    });

    collector.on('end', async (_collected, reason) => {
      try {
        if (reason !== 'ready' || !destId || !method) {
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
        const deps = buildMovementDeps(interaction.client, db);
        const result = await beginTransit(deps, interaction.user.id, destId, method);
        await interaction.editReply({
          content: result.ok ? `You set off on your journey…${harvestNote}` : `Cannot move: ${result.reason}`,
          components: [],
        });
      } catch {
        await interaction.editReply({ content: 'Something went wrong starting your journey.', components: [] }).catch(() => {});
      }
    });
  },
};

export default move;
