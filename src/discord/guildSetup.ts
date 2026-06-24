import type { Guild } from 'discord.js';
import { getDb } from '../db/connection.js';
import { buildMovementDeps } from './movementDeps.js';
import { buildMiningDeps } from './miningDeps.js';
import { buildTransitDeps } from './transitDeps.js';
import { buildWeatherDeps } from './weatherDeps.js';
import { reconcileLocations } from './locationReconcile.js';
import { reconcileWantedRoles } from './wantedRole.js';
import { tickPresence } from './presenceDisplay.js';
import { reconcile } from '../world/movement.js';
import { reconcileMining } from '../world/mining.js';
import { reconcileTransit } from '../world/transit.js';
import { initWeather } from '../world/weather.js';

/**
 * Bring one guild's world into a consistent state against its own database:
 * reconcile locations/transits/mining/movement, seed weather, sync the wanted
 * role, and refresh presence. Run on startup for each guild and on guildCreate
 * when the bot joins a new server.
 */
export async function setupGuild(guild: Guild): Promise<void> {
  const client = guild.client;
  const db = getDb(guild.id);
  await reconcileLocations(client, db);
  await reconcile(buildMovementDeps(client, db));
  await initWeather(buildWeatherDeps(client, db));
  await reconcileTransit(buildTransitDeps(client, db));
  await reconcileMining(buildMiningDeps(client, db));
  await reconcileWantedRoles(guild, db, Date.now());
  await tickPresence(client, db);
}
