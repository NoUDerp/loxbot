import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getStack, listStacks, setStackQuantity } from './inventoryStacks.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('inventoryStacks repo', () => {
  it('sets, reads, and lists stacks per holder', () => {
    const db = freshDb();
    setStackQuantity(db, 'player', 'u1', 'iron_ore', 5);
    setStackQuantity(db, 'player', 'u1', 'fuel_cell', 2);
    setStackQuantity(db, 'location', 'loc1', 'iron_ore', 9);
    expect(getStack(db, 'player', 'u1', 'iron_ore')?.quantity).toBe(5);
    expect(listStacks(db, 'player', 'u1').map((s) => s.item_id).sort()).toEqual(['fuel_cell', 'iron_ore']);
    expect(listStacks(db, 'location', 'loc1')).toHaveLength(1);
  });
  it('upserts the absolute quantity', () => {
    const db = freshDb();
    setStackQuantity(db, 'player', 'u1', 'iron_ore', 5);
    setStackQuantity(db, 'player', 'u1', 'iron_ore', 8);
    expect(getStack(db, 'player', 'u1', 'iron_ore')?.quantity).toBe(8);
  });
  it('deletes the row when quantity drops to zero or below', () => {
    const db = freshDb();
    setStackQuantity(db, 'player', 'u1', 'iron_ore', 5);
    setStackQuantity(db, 'player', 'u1', 'iron_ore', 0);
    expect(getStack(db, 'player', 'u1', 'iron_ore')).toBeUndefined();
  });
});
