import { ChannelType, type Guild } from 'discord.js';
import { pruneSafetyRecords } from '../ai/safety/retention.js';
import { getDb } from '../db/connection.js';
import { getGmRoleId } from '../db/repositories/config.js';
import { syncBotNickname } from './aiIdentity.js';
import { listStarports } from '../db/repositories/transitRoutes.js';
import { buildMovementDeps } from './movementDeps.js';
import { buildMiningDeps } from './miningDeps.js';
import { buildTransitDeps } from './transitDeps.js';
import { buildWeatherDeps } from './weatherDeps.js';
import { reconcileLocations } from './locationReconcile.js';
import { reconcileWantedRoles } from './wantedRole.js';
import { tickPresence } from './presenceDisplay.js';
import { grantRoleView, hideChannel } from './visibility.js';
import { reconcile } from '../world/movement.js';
import { reconcileMining } from '../world/mining.js';
import { reconcileTransit } from '../world/transit.js';
import { initWeather } from '../world/weather.js';
import type { Db } from '../types.js';

/** Re-hide each starport's shuttle channel so the bot keeps access (self-grant). */
async function rehideStarportVehicles(guild: Guild, db: Db): Promise<void> {
  const gmRoleId = getGmRoleId(db);
  for (const port of listStarports(db)) {
    const ch = await guild.client.channels.fetch(port.vehicle_channel_id).catch(() => null);
    if (!ch || ch.type !== ChannelType.GuildText) continue;
    await hideChannel(ch);
    if (gmRoleId) await grantRoleView(ch, gmRoleId);
  }
}

/**
 * Bring one guild's world into a consistent state against its own database:
 * reconcile locations/transits/mining/movement, seed weather, sync the wanted
 * role, and refresh presence. Run on startup for each guild and on guildCreate
 * when the bot joins a new server.
 */
export async function setupGuild(guild: Guild): Promise<void> {
  const client = guild.client;
  const db = getDb(guild.id);
  await syncBotNickname(guild, db);
  await reconcileLocations(client, db);
  await reconcile(buildMovementDeps(client, db));
  await initWeather(buildWeatherDeps(client, db));
  await reconcileTransit(buildTransitDeps(client, db));
  await rehideStarportVehicles(guild, db);
  await reconcileMining(buildMiningDeps(client, db));
  await reconcileWantedRoles(guild, db, Date.now());
  await tickPresence(client, db);
  pruneSafetyRecords(db, Date.now());
}
