import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getLocation } from '../db/repositories/locations.js';
import { getRoute } from '../db/repositories/transitRoutes.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { beginCharter, charterCost, charterableDestinations, ownedShips } from '../world/charter.js';
import type { Command } from '../types.js';

const charter: Command = {
  data: new SlashCommandBuilder().setName('charter').setDescription('Charter your own ship to fly to another starport on demand.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a starport to charter.', ephemeral: true });
      return;
    }
    const destinations = charterableDestinations(db, userId);
    const ships = ownedShips(db, userId);
    if (destinations.length === 0) { await interaction.reply({ content: 'You must be at a starport, and there must be another starport to fly to.', ephemeral: true }); return; }
    if (ships.length === 0) { await interaction.reply({ content: 'You do not own a ship.', ephemeral: true }); return; }
    const source = getRoute(db, player.current_location_id);

    const destSelect = new StringSelectMenuBuilder().setCustomId('charter:dest').setPlaceholder('Charter to which starport?')
      .addOptions(destinations.slice(0, 25).map((d) => ({ label: getLocation(db, d.id)?.name ?? d.id, value: d.id })));
    await interaction.reply({ content: 'Choose a destination starport:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(destSelect)] });
    const reply = await interaction.fetchReply();
    const destPick = await reply.awaitMessageComponent({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId }).catch(() => null);
    if (!destPick) { await interaction.editReply({ content: 'Charter cancelled (timed out).', components: [] }).catch(() => {}); return; }
    await destPick.deferUpdate();
    const destId = destPick.values[0];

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

    // Capture destination + cost BEFORE the charter (afterwards the player is in transit).
    const destName = getLocation(db, destId)?.name ?? destId;
    const chosenShip = ships.find((s) => s.instanceId === shipId);
    const fuel = source && chosenShip ? charterCost(source, chosenShip).fuel : 0;

    const result = await beginCharter(buildMovementDeps(interaction.client, db), userId, destId, shipId);
    let content = `Cannot charter: ${result.reason}`;
    if (result.ok) {
      const eta = result.arriveAt ? Math.round((result.arriveAt - Date.now()) / 1000) : 0;
      content = `Chartered to ${destName} — ${fuel} fuel, arriving in ~${eta}s.`;
    }
    await interaction.editReply({ content, components: [] });
  },
};

export default charter;
