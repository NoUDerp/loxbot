import type { Client } from 'discord.js';
import type { Db, WeatherDeps } from '../types.js';
import { announceChange, updatePinned } from './weatherDisplay.js';

export function buildWeatherDeps(client: Client, db: Db): WeatherDeps {
  return {
    db,
    now: () => Date.now(),
    rng: () => Math.random(),
    async onChange(locationId, prev, next) {
      await updatePinned(client, db, locationId, next);
      if (prev !== null && prev !== next) {
        await announceChange(client, db, locationId, next);
      }
    },
  };
}
