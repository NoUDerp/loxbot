import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { stealItem } from './trading.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'sq', name: 'Square', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1, max_stack: 0 });
  createPlayer(db, { userId: 'thief', characterName: 'T', species: 's', locationId: 'loc1', now: 0 });
  createPlayer(db, { userId: 'victim', characterName: 'V', species: 's', locationId: 'loc1', now: 0 });
  return db;
}

describe('stealItem', () => {
  it('takes a fungible unit from the victim', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'victim' }, 'ore', 3, 0);
    expect(stealItem(db, 'thief', 'victim', { kind: 'stack', itemId: 'ore', qty: 1 }, 5).ok).toBe(true);
    expect(getStack(db, 'player', 'victim', 'ore')?.quantity).toBe(2);
    expect(getStack(db, 'player', 'thief', 'ore')?.quantity).toBe(1);
  });
  it('takes a unique instance with stolen history', () => {
    const db = world();
    const id = createInstance(db, 'sword', 'player', 'victim', '[]');
    expect(stealItem(db, 'thief', 'victim', { kind: 'instance', instanceId: id }, 5).ok).toBe(true);
    expect(getInstance(db, id)).toMatchObject({ holder_type: 'player', holder_id: 'thief' });
    expect(JSON.parse(getInstance(db, id)!.history)).toEqual([{ event: 'stolen', at: 5 }]);
  });
  it('fizzles when the victim slipped away (not co-located)', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'victim' }, 'ore', 3, 0);
    setPlayerLocation(db, 'victim', null);
    expect(stealItem(db, 'thief', 'victim', { kind: 'stack', itemId: 'ore', qty: 1 }, 5).ok).toBe(false);
  });
  it('fizzles when the victim no longer holds the item', () => {
    const db = world();
    const id = createInstance(db, 'sword', 'player', 'victim', '[]');
    // someone else already took it
    expect(stealItem(db, 'thief', 'victim', { kind: 'instance', instanceId: id + 1 }, 5).ok).toBe(false);
  });
});
