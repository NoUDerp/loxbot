import { Events, type Client } from 'discord.js';
import { getDb } from '../db/connection.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { buildMiningDeps } from '../discord/miningDeps.js';
import { buildTransitDeps } from '../discord/transitDeps.js';
import { buildWeatherDeps } from '../discord/weatherDeps.js';
import { reconcile } from '../world/movement.js';
import { reconcileMining, tickMining } from '../world/mining.js';
import { reconcileTransit, tickTransit } from '../world/transit.js';
import { initWeather, tickWeather } from '../world/weather.js';
import { getConfig } from '../db/repositories/config.js';
import { reconcileWantedRoles, applyWantedRoleSweep } from '../discord/wantedRole.js';
import { tickPresence } from '../discord/presenceDisplay.js';
import { syncCommands } from '../discord/commandSync.js';
import { reconcileLocations } from '../discord/locationReconcile.js';
import type { BotClient } from '../types.js';
import type { BotEvent } from '../lib/loadEvents.js';

const ready: BotEvent = {
  name: Events.ClientReady,
  once: true,
  async execute(...args: unknown[]) {
    const client = args[0] as Client<true> & BotClient;
    console.log(`✅ Logged in as ${client.user.tag}`);
    const db = getDb();
    await syncCommands(client, db);
    await reconcileLocations(client, db);
    await reconcile(buildMovementDeps(client, db));
    const weatherDeps = buildWeatherDeps(client, db);
    await initWeather(weatherDeps);
    const intervalSec = Number(getConfig(db, 'weather_interval_seconds') ?? 900);
    setInterval(() => { void tickWeather(weatherDeps); }, intervalSec * 1000);
    const transitDeps = buildTransitDeps(client, db);
    await reconcileTransit(transitDeps);
    const transitTickSec = Number(getConfig(db, 'transit_tick_seconds') ?? 15);
    setInterval(() => { void tickTransit(transitDeps); }, transitTickSec * 1000);
    const miningDeps = buildMiningDeps(client, db);
    await reconcileMining(miningDeps);
    const miningTickSec = Number(getConfig(db, 'mining_tick_seconds') ?? 15);
    setInterval(() => { void tickMining(miningDeps); }, miningTickSec * 1000);
    await reconcileWantedRoles(client, db, Date.now());
    const wantedSweepSec = Number(getConfig(db, 'wanted_sweep_seconds') ?? 60);
    setInterval(() => { void applyWantedRoleSweep(client, getDb(), Date.now()); }, wantedSweepSec * 1000);
    await tickPresence(client, db);
    const presenceTickSec = Number(getConfig(db, 'presence_tick_seconds') ?? 15);
    setInterval(() => { void tickPresence(client, getDb()); }, presenceTickSec * 1000);
  },
};

export default ready;
