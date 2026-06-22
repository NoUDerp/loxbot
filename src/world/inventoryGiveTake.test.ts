import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { listInstances } from '../db/repositories/itemInstances.js';
import type { Holder } from '../types.js';
import { appendHistory, giveItem, holderContents, takeItem } from './inventory.js';

const player: Holder = { type: 'player', id: 'u1' };

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 10 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'legendary', value: 100, kind: 'gear', is_unique: 1, max_stack: 0 });
  return db;
}

describe('appendHistory', () => {
  it('appends an event to a JSON history array', () => {
    expect(appendHistory('[]', { event: 'created', at: 5 })).toBe('[{"event":"created","at":5}]');
  });
});

describe('giveItem / takeItem (fungible)', () => {
  it('stacks fungible items and rejects exceeding max_stack', () => {
    const db = world();
    expect(giveItem(db, player, 'ore', 6, 1).ok).toBe(true);
    expect(giveItem(db, player, 'ore', 4, 1).ok).toBe(true);    // total 10 == max_stack
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(10);
    expect(giveItem(db, player, 'ore', 1, 1).ok).toBe(false);    // would exceed max_stack 10
  });
  it('rejects an unknown item id', () => {
    const db = world();
    expect(giveItem(db, player, 'nope', 1, 1).ok).toBe(false);
  });
  it('takes fungible quantity, deleting at zero and rejecting when insufficient', () => {
    const db = world();
    giveItem(db, player, 'ore', 5, 1);
    expect(takeItem(db, player, 'ore', 3).ok).toBe(true);
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(2);
    expect(takeItem(db, player, 'ore', 5).ok).toBe(false);       // only 2 left
    expect(takeItem(db, player, 'ore', 2).ok).toBe(true);
    expect(getStack(db, 'player', 'u1', 'ore')).toBeUndefined();
  });
});

describe('giveItem / takeItem (unique)', () => {
  it('creates N instances with a created history event', () => {
    const db = world();
    expect(giveItem(db, player, 'sword', 2, 7).ok).toBe(true);
    const instances = listInstances(db, 'player', 'u1');
    expect(instances).toHaveLength(2);
    expect(JSON.parse(instances[0].history)).toEqual([{ event: 'created', at: 7 }]);
  });
  it('takes (deletes) unique instances of an item', () => {
    const db = world();
    giveItem(db, player, 'sword', 2, 1);
    expect(takeItem(db, player, 'sword', 1).ok).toBe(true);
    expect(listInstances(db, 'player', 'u1')).toHaveLength(1);
  });
});

describe('holderContents', () => {
  it('returns stacks and instances joined with defs', () => {
    const db = world();
    giveItem(db, player, 'ore', 3, 1);
    giveItem(db, player, 'sword', 1, 1);
    const c = holderContents(db, player);
    expect(c.stacks).toEqual([{ itemId: 'ore', quantity: 3, name: 'Ore', rarity: 'common' }]);
    expect(c.instances).toHaveLength(1);
    expect(c.instances[0]).toMatchObject({ itemId: 'sword', name: 'Sword', rarity: 'legendary' });
  });
});
