import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { lastStealAt } from '../db/repositories/theftLog.js';
import { setStealCooldownSeconds } from '../db/repositories/config.js';
import { attemptSteal } from './trading.js';
import { getWanted } from '../db/repositories/wanted.js';
import { isWanted } from './law.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'sq', name: 'Square', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  createPlayer(db, { userId: 'thief', characterName: 'T', species: 's', locationId: 'loc1', now: 0 });
  createPlayer(db, { userId: 'victim', characterName: 'V', species: 's', locationId: 'loc1', now: 0 });
  giveItem(db, { type: 'player', id: 'victim' }, 'ore', 5, 0);
  return db;
}

describe('attemptSteal', () => {
  it('rejects stealing from yourself or when not co-located', () => {
    const db = world();
    expect(attemptSteal(db, 'thief', 'thief', 1, () => 0).outcome).toBe('rejected');
    setPlayerLocation(db, 'victim', null);
    expect(attemptSteal(db, 'thief', 'victim', 1, () => 0).outcome).toBe('rejected');
  });
  it('returns empty (no log) when the victim has nothing', () => {
    const db = world();
    createPlayer(db, { userId: 'broke', characterName: 'X', species: 's', locationId: 'loc1', now: 0 });
    expect(attemptSteal(db, 'thief', 'broke', 1, () => 0).outcome).toBe('empty');
    expect(lastStealAt(db, 'thief')).toBeUndefined();
  });
  it('succeeds when rng is below chance and logs (caught=0)', () => {
    const db = world();
    expect(attemptSteal(db, 'thief', 'victim', 1000, () => 0.1).outcome).toBe('success'); // 0.1 < 0.5
    expect(lastStealAt(db, 'thief')).toBe(1000);
  });
  it('is caught when rng is at/above chance and logs', () => {
    const db = world();
    expect(attemptSteal(db, 'thief', 'victim', 1000, () => 0.9).outcome).toBe('caught'); // 0.9 >= 0.5
    expect(lastStealAt(db, 'thief')).toBe(1000);
  });
  it('rejects a second attempt within the cooldown window', () => {
    const db = world();
    setStealCooldownSeconds(db, 60); // 60s
    attemptSteal(db, 'thief', 'victim', 1000, () => 0.9);
    expect(attemptSteal(db, 'thief', 'victim', 1000 + 30_000, () => 0.1).outcome).toBe('rejected'); // 30s < 60s
    expect(attemptSteal(db, 'thief', 'victim', 1000 + 61_000, () => 0.1).outcome).toBe('success'); // past cooldown
  });
  it('marks the thief wanted (crime=theft, victim recorded) only when caught', () => {
    const db = world();
    const caught = attemptSteal(db, 'thief', 'victim', 1000, () => 0.99); // 0.99 >= 0.5 => caught
    expect(caught.outcome).toBe('caught');
    const w = getWanted(db, 'thief')!;
    expect(w.crime).toBe('theft');
    expect(w.victim_id).toBe('victim');
    expect(isWanted(db, 'thief', 1000)).toBe(true);
  });
  it('does not mark the thief wanted on a successful (uncaught) steal', () => {
    const db = world();
    const ok = attemptSteal(db, 'thief', 'victim', 1000, () => 0.0); // 0.0 < 0.5 => success
    expect(ok.outcome).toBe('success');
    expect(getWanted(db, 'thief')).toBeUndefined();
  });
});
