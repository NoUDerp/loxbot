import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { conditionFor, eitherBlocks, locationBlocks, worstMultiplier } from './weatherEffects.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertCondition(db, { name: 'clear', emoji: '', travel_multiplier: 1.0, blocks_travel: 0, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
  upsertCondition(db, { name: 'storm', emoji: '', travel_multiplier: 2.0, blocks_travel: 0, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
  upsertCondition(db, { name: 'blizzard', emoji: '', travel_multiplier: 1.5, blocks_travel: 1, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
  setLocationWeather(db, 'clearLoc', 'clear', 1);
  setLocationWeather(db, 'stormLoc', 'storm', 1);
  setLocationWeather(db, 'blizLoc', 'blizzard', 1);
  return db;
}

describe('weatherEffects', () => {
  it('conditionFor returns the condition row or null for no weather', () => {
    const db = world();
    expect(conditionFor(db, 'stormLoc')?.travel_multiplier).toBe(2.0);
    expect(conditionFor(db, 'unknown')).toBeNull();
  });
  it('locationBlocks reflects blocks_travel', () => {
    const db = world();
    expect(locationBlocks(db, 'blizLoc')).toBe(true);
    expect(locationBlocks(db, 'clearLoc')).toBe(false);
    expect(locationBlocks(db, 'noWeather')).toBe(false);
  });
  it('eitherBlocks is true if origin or destination blocks', () => {
    const db = world();
    expect(eitherBlocks(db, 'clearLoc', 'blizLoc')).toBe(true);
    expect(eitherBlocks(db, 'blizLoc', 'clearLoc')).toBe(true);
    expect(eitherBlocks(db, 'clearLoc', 'stormLoc')).toBe(false);
  });
  it('worstMultiplier takes the max of the two endpoints, default 1.0', () => {
    const db = world();
    expect(worstMultiplier(db, 'clearLoc', 'stormLoc')).toBe(2.0);
    expect(worstMultiplier(db, 'stormLoc', 'clearLoc')).toBe(2.0);
    expect(worstMultiplier(db, 'clearLoc', 'noWeather')).toBe(1.0);
    expect(worstMultiplier(db, 'noWeatherA', 'noWeatherB')).toBe(1.0);
  });
});
