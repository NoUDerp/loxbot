import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getLocation } from '../db/repositories/locations.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { beginCharter, charterCost, charterableRoutes, ownedShips } from '../world/charter.js';
import type { Command } from '../types.js';

const charter: Command = {
  data: new SlashCommandBuilder().setName('charter').setDescription('Charter your own ship to fly a route on demand.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a spaceport to charter.', ephemeral: true });
      return;
    }
    const routes = charterableRoutes(db, userId);
    const ships = ownedShips(db, userId);
    if (routes.length === 0) { await interaction.reply({ content: 'No routes depart from here.', ephemeral: true }); return; }
    if (ships.length === 0) { await interaction.reply({ content: 'You do not own a ship.', ephemeral: true }); return; }

    const routeSelect = new StringSelectMenuBuilder().setCustomId('charter:route').setPlaceholder('Charter to where?')
      .addOptions(routes.slice(0, 25).map((r) => ({ label: getLocation(db, r.dest_location_id)?.name ?? r.dest_location_id, value: r.id })));
    await interaction.reply({ content: 'Choose a destination:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(routeSelect)] });
    const reply = await interaction.fetchReply();
    const routePick = await reply.awaitMessageComponent({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId }).catch(() => null);
    if (!routePick) { await interaction.editReply({ content: 'Charter cancelled (timed out).', components: [] }).catch(() => {}); return; }
    await routePick.deferUpdate();
    const routeId = routePick.values[0];

    let shipId = ships[0].instanceId;
    if (ships.length > 1) {
      const shipSelect = new StringSelectMenuBuilder().setCustomId('charter:ship').setPlaceholder('Which ship?')
        .addOptions(ships.slice(0, 25).map((s) => ({ label: s.name, value: String(s.instanceId) })));
      await interaction.editReply({ content: 'Choose a ship:', components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(shipSelect)] });
      const shipPick = await reply.awaitMessageComponent({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId }).catch(() => null);
      if (!shipPick) { await interaction.editReply({ content: 'Charter cancelled (timed out).', components: [] }).catch(() => {}); return; }
      await shipPick.deferUpdate();
      shipId = Number(shipPick.values[0]);
    }

    // Capture the destination + cost BEFORE the charter (afterwards the player is in transit, so charterableRoutes() is empty).
    const destRoute = routes.find((r) => r.id === routeId);
    const chosenShip = ships.find((s) => s.instanceId === shipId);
    const destName = destRoute ? getLocation(db, destRoute.dest_location_id)?.name ?? destRoute.dest_location_id : 'your destination';
    const fuel = destRoute && chosenShip ? charterCost(destRoute, chosenShip).fuel : 0;

    const result = await beginCharter(buildMovementDeps(interaction.client, db), userId, routeId, shipId);
    let content = `Cannot charter: ${result.reason}`;
    if (result.ok) {
      const eta = result.arriveAt ? Math.round((result.arriveAt - Date.now()) / 1000) : 0;
      content = `Chartered to ${destName} — ${fuel} fuel, arriving in ~${eta}s.`;
    }
    await interaction.editReply({ content, components: [] });
  },
};

export default charter;
