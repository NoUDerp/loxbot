import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { setCarryLimitKg } from '../db/repositories/config.js';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { upsertNode } from '../db/repositories/resourceNodes.js';
import { getSession, insertSession } from '../db/repositories/miningSessions.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import type { MiningSessionRow } from '../types.js';
import { giveItem } from './inventory.js';
import { cancelSession, completeSession, haulNote } from './mining.js';

const MIN = 60000;
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'forest', name: 'Loc', now: 0 });
  setLocationBiome(db, 'loc1', 'forest');
  defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
  setBiomeResource(db, { biome: 'forest', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
  createPlayer(db, { userId: 'u1', characterName: 'P', species: 's', locationId: 'loc1', now: 0 });
  return db;
}
function sess(): MiningSessionRow {
  return { player_id: 'u1', location_id: 'loc1', item_id: 'wood', method: 'gather', started_at: 0, ends_at: 600000, accrued: 0 };
}

describe('completeSession / cancelSession', () => {
  it('settles, deposits floor(accrued), and removes the session', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess());
    const r = completeSession(db, 'u1', 1 * MIN);  // extract 10, alone
    expect(r).toMatchObject({ playerId: 'u1', itemId: 'wood', locationId: 'loc1', deposited: 10 });
    expect(getStack(db, 'player', 'u1', 'wood')?.quantity).toBe(10);
    expect(getSession(db, 'u1')).toBeUndefined();
  });
  it('applies weather loot_modifier and floors', () => {
    const db = world();
    upsertCondition(db, { name: 'storm', emoji: '⛈️', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 1, loot_modifier: 0.5, discovery_modifier: 1, description: '' });
    setLocationWeather(db, 'loc1', 'storm', 0);
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess());
    const r = completeSession(db, 'u1', 1 * MIN);  // accrued 10 × 0.5 = 5
    expect(r?.deposited).toBe(5);
    expect(getStack(db, 'player', 'u1', 'wood')?.quantity).toBe(5);
  });
  it('cancel deposits the partial accrual', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess());
    const r = cancelSession(db, 'u1', 30000);       // 0.5 min × 10 = 5
    expect(r?.deposited).toBe(5);
    expect(getSession(db, 'u1')).toBeUndefined();
  });
  it('deposits nothing when the floored haul is zero', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess());
    const r = completeSession(db, 'u1', 1000);       // ~0.167 → floor 0
    expect(r?.deposited).toBe(0);
    expect(getStack(db, 'player', 'u1', 'wood')).toBeUndefined();
  });
  describe('a haul over what they can carry (2026-12-21)', () => {
    /** 10 wood gathered by someone already carrying `held`, with room for `max` in all. */
    function haul(held: number, max: number) {
      const db = world();
      if (held > 0) giveItem(db, { type: 'player', id: 'u1' }, 'wood', held, 0);
      setCarryLimitKg(db, { base: max, perEnergy: 0 });
      upsertNode(db, 'loc1', 'wood', 100, 0);
      insertSession(db, sess());
      const r = completeSession(db, 'u1', 1 * MIN);
      return { deposited: r?.deposited, left: r?.left, carried: getStack(db, 'player', 'u1', 'wood')?.quantity ?? 0, onTheGround: getStack(db, 'location', 'loc1', 'wood')?.quantity ?? 0 };
    }
    it('puts in as many as fit, and leaves the rest on the ground', () => {
      expect(haul(3, 8)).toEqual({ deposited: 5, left: 5, carried: 8, onTheGround: 5 });
    });
    it('puts in none when there is no room', () => {
      expect(haul(8, 8)).toEqual({ deposited: 0, left: 10, carried: 8, onTheGround: 10 });
    });
    it('takes nothing away from someone over a limit a GM lowered since', () => {
      expect(haul(20, 8)).toEqual({ deposited: 0, left: 10, carried: 20, onTheGround: 10 });
    });
    it('leaves none when it all fits exactly', () => {
      expect(haul(0, 10)).toEqual({ deposited: 10, left: 0, carried: 10, onTheGround: 0 });
    });
  });
  it('claims nothing for an item that no longer exists', () => {
    const db = world();
    upsertNode(db, 'loc1', 'wood', 100, 0);
    insertSession(db, sess());
    db.prepare("DELETE FROM item_defs WHERE id = 'wood'").run();
    expect(completeSession(db, 'u1', 1 * MIN)).toMatchObject({ deposited: 0, left: 0 });
    expect(getStack(db, 'location', 'loc1', 'wood')).toBeUndefined();
  });
  it('returns null when the player has no session', () => {
    const db = world();
    expect(completeSession(db, 'u1', 1000)).toBeNull();
    expect(cancelSession(db, 'u1', 1000)).toBeNull();
  });
});

describe('haulNote: what a reply says of a harvest that leaving ended', () => {
  it.each([
    [{}, ''],
    [{ harvested: 5 }, ' You stop harvesting and pocket 5.'],
    [{ harvested: 5, left: 3 }, ' You stop harvesting and pocket 5. The other 3 are left on the ground.'],
    [{ harvested: 5, left: 1 }, ' You stop harvesting and pocket 5. The other one is left on the ground.'],
    [{ left: 3 }, " You stop harvesting. You can't carry the 3 you gathered, so they are left on the ground."],
    [{ left: 1 }, " You stop harvesting. You can't carry the one you gathered, so it is left on the ground."],
  ])('%j', (haul, note) => {
    expect(haulNote(haul)).toBe(note);
  });
});
