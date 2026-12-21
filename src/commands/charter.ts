import { SlashCommandBuilder } from 'discord.js';
import { askChoice } from '../discord/reactionPrompt.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getLocation } from '../db/repositories/locations.js';
import { getRoute } from '../db/repositories/transitRoutes.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { beginCharter, charterCost, charterableDestinations, ownedShips } from '../world/charter.js';
import { haulNote } from '../world/mining.js';
import type { Command } from '../types.js';

const charter: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('charter').setDescription('Charter your own ship to fly to another starport on demand.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.editReply({ content: 'You must be at a starport to charter.' });
      return;
    }
    const destinations = charterableDestinations(db, userId);
    const ships = ownedShips(db, userId);
    if (destinations.length === 0) { await interaction.editReply({ content: 'You must be at a starport, and there must be another starport to fly to.' }); return; }
    if (ships.length === 0) { await interaction.editReply({ content: 'You do not own a ship.' }); return; }
    const source = getRoute(db, player.current_location_id);

    const timedOut = () => interaction.editReply({ content: 'Charter cancelled (timed out).', components: [] }).catch(() => {});
    const destId = await askChoice(interaction, 'Charter to which starport?', destinations.map((d) => ({
      label: getLocation(db, d.id)?.name ?? d.id,
      value: d.id,
    })));
    if (!destId) { await timedOut(); return; }

    let shipId = ships[0].instanceId;
    if (ships.length > 1) {
      const picked = await askChoice(interaction, 'Which ship?', ships.map((s) => ({ label: s.label, value: s.instanceId })), { private: true });
      if (picked === null) { await timedOut(); return; }
      shipId = picked;
    }

    // Capture destination + cost BEFORE the charter (afterwards the player is in transit).
    const destName = getLocation(db, destId)?.name ?? destId;
    const chosenShip = ships.find((s) => s.instanceId === shipId);
    const fuel = source && chosenShip ? charterCost(source, chosenShip).fuel : 0;

    const result = await beginCharter(buildMovementDeps(interaction.client, db), userId, destId, shipId);
    let content = `Cannot charter: ${result.reason}`;
    if (result.ok) {
      const eta = result.arriveAt ? Math.round((result.arriveAt - Date.now()) / 1000) : 0;
      content = `Chartered to ${destName} — ${fuel} fuel, arriving in ~${eta}s.${haulNote(result)}`;
    }
    await interaction.editReply({ content, components: [] });
  },
};

export default charter;
