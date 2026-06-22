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
});
