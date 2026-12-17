import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { giveOne } from './trading.js';
import { getFamiliarity, INTERACT_GAIN, noteActivity } from './familiarity.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'sq', name: 'Square', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1, max_stack: 0 });
  createPlayer(db, { userId: 'a', characterName: 'A', species: 's', locationId: 'loc1', now: 0 });
  createPlayer(db, { userId: 'b', characterName: 'B', species: 's', locationId: 'loc1', now: 0 });
  return db;
}

describe('giveOne', () => {
  it('gives a fungible stack unit to a co-located player', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'a' }, 'ore', 3, 0);
    expect(giveOne(db, 'a', 'b', { kind: 'stack', itemId: 'ore', qty: 2 }, 1).ok).toBe(true);
    expect(getStack(db, 'player', 'a', 'ore')?.quantity).toBe(1);
    expect(getStack(db, 'player', 'b', 'ore')?.quantity).toBe(2);
  });
  it('gives a unique instance with given history', () => {
    const db = world();
    const id = createInstance(db, 'sword', 'player', 'a', '[]');
    expect(giveOne(db, 'a', 'b', { kind: 'instance', instanceId: id }, 5).ok).toBe(true);
    expect(getInstance(db, id)).toMatchObject({ holder_type: 'player', holder_id: 'b' });
    expect(JSON.parse(getInstance(db, id)!.history)).toEqual([{ event: 'given', at: 5 }]);
  });
  it('rejects when not co-located', () => {
    const db = world();
    setPlayerLocation(db, 'b', null);
    giveItem(db, { type: 'player', id: 'a' }, 'ore', 1, 0);
    expect(giveOne(db, 'a', 'b', { kind: 'stack', itemId: 'ore', qty: 1 }, 1).ok).toBe(false);
  });
  it('rejects giving to yourself', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'a' }, 'ore', 1, 0);
    expect(giveOne(db, 'a', 'a', { kind: 'stack', itemId: 'ore', qty: 1 }, 1).ok).toBe(false);
  });

  it('a give is done together: they come to know each other, if the other was around lately (2026-12-17)', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'a' }, 'ore', 3, 0);
    giveOne(db, 'a', 'b', { kind: 'stack', itemId: 'ore', qty: 1 }, 1_000);
    expect(getFamiliarity(db, 'a', 'b')).toBe(0); // b idle: can't be farmed alone
    noteActivity(db, 'b', { channelId: 'loc1', locationId: 'loc1' }, 2_000);
    giveOne(db, 'a', 'b', { kind: 'stack', itemId: 'ore', qty: 1 }, 3_000);
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a')]).toEqual([INTERACT_GAIN, INTERACT_GAIN]);
    // A give that fails counts for nothing, even in a later hour with b around.
    noteActivity(db, 'b', { channelId: 'loc1', locationId: 'loc1' }, 2 * 3_600_000);
    expect(giveOne(db, 'a', 'b', { kind: 'stack', itemId: 'ore', qty: 5 }, 2 * 3_600_000 + 1).ok).toBe(false);
    expect(getFamiliarity(db, 'a', 'b')).toBe(INTERACT_GAIN);
  });
});
