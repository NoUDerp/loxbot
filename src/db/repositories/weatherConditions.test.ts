import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getCondition, listConditions, removeCondition, upsertCondition } from './weatherConditions.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
const storm = {
  name: 'storm', emoji: '⛈', travel_multiplier: 2.0, blocks_travel: 0 as const,
  combat_modifier: 1.5, loot_modifier: 0.8, discovery_modifier: 0.7, description: 'A violent storm.',
};

describe('weatherConditions repo', () => {
  it('upserts and reads a condition', () => {
    const db = freshDb();
    upsertCondition(db, storm);
    expect(getCondition(db, 'storm')).toMatchObject({ travel_multiplier: 2.0, emoji: '⛈' });
  });
  it('upsert overwrites existing fields', () => {
    const db = freshDb();
    upsertCondition(db, storm);
    upsertCondition(db, { ...storm, travel_multiplier: 3.0, blocks_travel: 1 });
    expect(getCondition(db, 'storm')).toMatchObject({ travel_multiplier: 3.0, blocks_travel: 1, discovery_modifier: 0.7 });
    expect(listConditions(db)).toHaveLength(1);
  });
  it('removes a condition', () => {
    const db = freshDb();
    upsertCondition(db, storm);
    removeCondition(db, 'storm');
    expect(getCondition(db, 'storm')).toBeUndefined();
  });
});
