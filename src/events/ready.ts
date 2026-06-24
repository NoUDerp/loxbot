import { Events, type Client } from 'discord.js';
import { getDb, migrateLegacyDb } from '../db/connection.js';
import { buildMiningDeps } from '../discord/miningDeps.js';
import { buildTransitDeps } from '../discord/transitDeps.js';
import { buildWeatherDeps } from '../discord/weatherDeps.js';
import { tickMining } from '../world/mining.js';
import { tickTransit } from '../world/transit.js';
import { tickWeather } from '../world/weather.js';
import { applyWantedRoleSweep } from '../discord/wantedRole.js';
import { tickPresence } from '../discord/presenceDisplay.js';
import { syncCommands } from '../discord/commandSync.js';
import { setupGuild } from '../discord/guildSetup.js';
import type { BotClient } from '../types.js';
import type { BotEvent } from '../lib/loadEvents.js';

// Fixed background cadences (seconds). One database per guild means one timer
// per concern that loops the bot's current guilds, rather than per-guild timers.
const WEATHER_SEC = 900;
const TRANSIT_SEC = 15;
const MINING_SEC = 15;
const WANTED_SWEEP_SEC = 60;
const PRESENCE_SEC = 15;

const ready: BotEvent = {
  name: Events.ClientReady,
  once: true,
  async execute(...args: unknown[]) {
    const client = args[0] as Client<true> & BotClient;
    console.log(`✅ Logged in as ${client.user.tag} (${client.guilds.cache.size} guild(s))`);

    // Slash commands are application-level; register once, hashed in a meta DB.
    await syncCommands(client, getDb('_meta'));

    // Per-guild world setup against each guild's own database.
    for (const guild of client.guilds.cache.values()) {
      // One-time adoption of a legacy single-world DB (only safe with one guild).
      if (client.guilds.cache.size === 1) migrateLegacyDb(guild.id);
      try {
        await setupGuild(guild);
      } catch (error) {
        console.error(`startup setup failed for guild ${guild.id}:`, error);
      }
    }

    // Background ticks: each fires once and processes every current guild.
    setInterval(() => {
      for (const g of client.guilds.cache.values()) void tickWeather(buildWeatherDeps(client, getDb(g.id)));
    }, WEATHER_SEC * 1000);
    setInterval(() => {
      for (const g of client.guilds.cache.values()) void tickTransit(buildTransitDeps(client, getDb(g.id)));
    }, TRANSIT_SEC * 1000);
    setInterval(() => {
      for (const g of client.guilds.cache.values()) void tickMining(buildMiningDeps(client, getDb(g.id)));
    }, MINING_SEC * 1000);
    setInterval(() => {
      for (const g of client.guilds.cache.values()) void applyWantedRoleSweep(g, getDb(g.id), Date.now());
    }, WANTED_SWEEP_SEC * 1000);
    setInterval(() => {
      for (const g of client.guilds.cache.values()) void tickPresence(client, getDb(g.id));
    }, PRESENCE_SEC * 1000);
  },
};

export default ready;
