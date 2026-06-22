import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { createPlayer } from '../db/repositories/players.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { dropInstance, dropStack, giveItem, pickUpInstance, pickUpStack } from './inventory.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1, max_stack: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'P', species: 's', locationId: 'loc1', now: 1 });
  return db;
}

describe('dropStack / pickUpStack', () => {
  it('moves one fungible unit player -> location and back', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 3, 1);
    expect(dropStack(db, 'u1', 'ore', 1).ok).toBe(true);
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(2);
    expect(getStack(db, 'location', 'loc1', 'ore')?.quantity).toBe(1);
    expect(pickUpStack(db, 'u1', 'ore', 1).ok).toBe(true);
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(3);
    expect(getStack(db, 'location', 'loc1', 'ore')).toBeUndefined();
  });
  it('rejects dropping what you do not have', () => {
    const db = world();
    expect(dropStack(db, 'u1', 'ore', 1).ok).toBe(false);
  });
  it('moves multiple fungible units at once', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 5, 1);
    expect(dropStack(db, 'u1', 'ore', 3).ok).toBe(true);
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(2);
    expect(getStack(db, 'location', 'loc1', 'ore')?.quantity).toBe(3);
    expect(pickUpStack(db, 'u1', 'ore', 2).ok).toBe(true);
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(4);
    expect(getStack(db, 'location', 'loc1', 'ore')?.quantity).toBe(1);
  });
});

describe('dropInstance / pickUpInstance', () => {
  it('moves a unique instance player -> location with history, and back', () => {
    const db = world();
    const id = createInstance(db, 'sword', 'player', 'u1', '[]');
    expect(dropInstance(db, 'u1', id, 5).ok).toBe(true);
    expect(getInstance(db, id)).toMatchObject({ holder_type: 'location', holder_id: 'loc1' });
    expect(JSON.parse(getInstance(db, id)!.history)).toEqual([{ event: 'dropped', at: 5 }]);
    expect(pickUpInstance(db, 'u1', id, 6).ok).toBe(true);
    expect(getInstance(db, id)).toMatchObject({ holder_type: 'player', holder_id: 'u1' });
    expect(JSON.parse(getInstance(db, id)!.history)).toEqual([{ event: 'dropped', at: 5 }, { event: 'picked_up', at: 6 }]);
  });
  it('rejects picking up an instance not at your location', () => {
    const db = world();
    const id = createInstance(db, 'sword', 'location', 'elsewhere', '[]');
    expect(pickUpInstance(db, 'u1', id, 1).ok).toBe(false);
  });
});
