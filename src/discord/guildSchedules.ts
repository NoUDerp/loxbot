import type { Guild } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getConfig } from '../db/repositories/config.js';
import { buildMiningDeps } from './miningDeps.js';
import { buildTransitDeps } from './transitDeps.js';
import { buildWeatherDeps } from './weatherDeps.js';
import { tickMining } from '../world/mining.js';
import { tickTransit } from '../world/transit.js';
import { tickWeather } from '../world/weather.js';
import { applyWantedRoleSweep } from './wantedRole.js';
import { tickPresence } from './presenceDisplay.js';
import { pruneSafetyRecords } from '../ai/safety/retention.js';
import { HOUR_MS } from '../ai/throttle.js';
import { pruneFamiliarityRecords } from '../world/familiarity.js';

// Per-guild background timers so each server's configured cadences apply.
const schedules = new Map<string, NodeJS.Timeout[]>();

function seconds(db: ReturnType<typeof getDb>, key: string, fallback: number): number {
  const v = Number(getConfig(db, key) ?? fallback);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

/**
 * Start (or restart) the background ticks for one guild, reading that guild's
 * own interval config. Replaces any existing timers for the guild, so it can be
 * called again to apply a changed interval immediately.
 */
export function startGuildSchedules(guild: Guild): void {
  stopGuildSchedules(guild.id);
  const client = guild.client;
  const db = getDb(guild.id);
  const timers: NodeJS.Timeout[] = [
    setInterval(() => { void tickWeather(buildWeatherDeps(client, getDb(guild.id))); }, seconds(db, 'weather_interval_seconds', 900) * 1000),
    setInterval(() => { void tickTransit(buildTransitDeps(client, getDb(guild.id))); }, seconds(db, 'transit_tick_seconds', 15) * 1000),
    setInterval(() => { void tickMining(buildMiningDeps(client, getDb(guild.id))); }, seconds(db, 'mining_tick_seconds', 15) * 1000),
    setInterval(() => { void applyWantedRoleSweep(guild, getDb(guild.id), Date.now()); }, seconds(db, 'wanted_sweep_seconds', 60) * 1000),
    setInterval(() => { void tickPresence(client, getDb(guild.id)); }, seconds(db, 'presence_tick_seconds', 15) * 1000),
    setInterval(() => { pruneSafetyRecords(getDb(guild.id), Date.now()); pruneFamiliarityRecords(getDb(guild.id), Date.now()); }, HOUR_MS),
  ];
  schedules.set(guild.id, timers);
}

/** Stop a guild's background ticks (on leave). */
export function stopGuildSchedules(guildId: string): void {
  const timers = schedules.get(guildId);
  if (!timers) return;
  for (const t of timers) clearInterval(t);
  schedules.delete(guildId);
}
