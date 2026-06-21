import { getLocationWeather } from '../db/repositories/locationWeather.js';
import { getCondition } from '../db/repositories/weatherConditions.js';
import type { Db, WeatherConditionRow } from '../types.js';

export function conditionFor(db: Db, locationId: string): WeatherConditionRow | null {
  const weather = getLocationWeather(db, locationId);
  if (!weather) return null;
  return getCondition(db, weather.condition) ?? null;
}

export function locationBlocks(db: Db, locationId: string): boolean {
  return conditionFor(db, locationId)?.blocks_travel === 1;
}

export function eitherBlocks(db: Db, fromId: string, toId: string): boolean {
  return locationBlocks(db, fromId) || locationBlocks(db, toId);
}

export function worstMultiplier(db: Db, fromId: string, toId: string): number {
  const from = conditionFor(db, fromId)?.travel_multiplier ?? 1.0;
  const to = conditionFor(db, toId)?.travel_multiplier ?? 1.0;
  return Math.max(from, to);
}
