import { Events, type Client } from 'discord.js';
import { getDb } from '../db/connection.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { buildWeatherDeps } from '../discord/weatherDeps.js';
import { reconcile } from '../world/movement.js';
import { initWeather, tickWeather } from '../world/weather.js';
import { getConfig } from '../db/repositories/config.js';
import type { BotEvent } from '../lib/loadEvents.js';

const ready: BotEvent = {
  name: Events.ClientReady,
  once: true,
  async execute(...args: unknown[]) {
    const client = args[0] as Client<true>;
    console.log(`✅ Logged in as ${client.user.tag}`);
    const db = getDb();
    await reconcile(buildMovementDeps(client, db));
    const weatherDeps = buildWeatherDeps(client, db);
    await initWeather(weatherDeps);
    const intervalSec = Number(getConfig(db, 'weather_interval_seconds') ?? 900);
    setInterval(() => { void tickWeather(weatherDeps); }, intervalSec * 1000);
  },
};

export default ready;
