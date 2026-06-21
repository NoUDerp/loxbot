import { listBiomeConditions, listTransitionsFrom } from '../db/repositories/biomes.js';
import type { Db } from '../types.js';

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
