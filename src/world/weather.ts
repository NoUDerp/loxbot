import { listBiomeConditions, listTransitionsFrom } from '../db/repositories/biomes.js';
import { listActiveLocationsWithBiome } from '../db/repositories/locations.js';
import { getLocationWeather, setLocationWeather } from '../db/repositories/locationWeather.js';
import type { Db, WeatherDeps } from '../types.js';

/** Weighted pick from [{value, weight}]; rng() in [0,1). Returns null if empty. */
function weightedPick(items: { value: string; weight: number }[], rng: () => number): string | null {
  const total = items.reduce((sum, i) => sum + i.weight, 0);
  if (total <= 0) return null;
  let r = rng() * total;
  for (const item of items) {
    r -= item.weight;
    if (r < 0) return item.value;
  }
  return items[items.length - 1].value; // float safety
}

export function initialCondition(db: Db, biome: string, rng: () => number): string | null {
  const items = listBiomeConditions(db, biome).map((c) => ({ value: c.condition, weight: c.base_weight }));
  return weightedPick(items, rng);
}

export function nextCondition(db: Db, biome: string, current: string, rng: () => number): string | null {
  const transitions = listTransitionsFrom(db, biome, current);
  if (transitions.length > 0) {
    return weightedPick(transitions.map((t) => ({ value: t.to_condition, weight: t.weight })), rng);
  }
  return initialCondition(db, biome, rng);
}

/** On startup: seed weather for biome locations that have none, then notify. */
export async function initWeather(deps: WeatherDeps): Promise<void> {
  for (const loc of listActiveLocationsWithBiome(deps.db)) {
    if (getLocationWeather(deps.db, loc.id)) continue;
    const condition = initialCondition(deps.db, loc.biome as string, deps.rng);
    if (!condition) continue;
    setLocationWeather(deps.db, loc.id, condition, deps.now());
    try {
      await deps.onChange(loc.id, null, condition);
    } catch (error) {
      console.error(`weather initWeather onChange failed for ${loc.id}:`, error);
    }
  }
}

/** One interval step: advance every biome location's weather. */
export async function tickWeather(deps: WeatherDeps): Promise<void> {
  for (const loc of listActiveLocationsWithBiome(deps.db)) {
    const current = getLocationWeather(deps.db, loc.id);
    const prev = current?.condition ?? null;
    const next = prev
      ? nextCondition(deps.db, loc.biome as string, prev, deps.rng)
      : initialCondition(deps.db, loc.biome as string, deps.rng);
    if (!next) continue;
    setLocationWeather(deps.db, loc.id, next, deps.now());
    try {
      await deps.onChange(loc.id, prev, next);
    } catch (error) {
      console.error(`weather tickWeather onChange failed for ${loc.id}:`, error);
    }
  }
}
