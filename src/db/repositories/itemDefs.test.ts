import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { defineItem, getItemDef, listItemDefs, removeItemDef } from './itemDefs.js';
import type { ItemDefRow } from '../../types.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
const ore: ItemDefRow = { id: 'iron_ore', name: 'Iron Ore', description: 'Raw iron.', rarity: 'common', value: 5, kind: 'material', is_unique: 0, max_stack: 99 };

describe('itemDefs repo', () => {
  it('defines, reads, and lists item defs', () => {
    const db = freshDb();
    defineItem(db, ore);
    expect(getItemDef(db, 'iron_ore')).toMatchObject({ name: 'Iron Ore', value: 5, is_unique: 0, max_stack: 99 });
    expect(listItemDefs(db)).toHaveLength(1);
  });
  it('upserts on redefine', () => {
    const db = freshDb();
    defineItem(db, ore);
    defineItem(db, { ...ore, value: 9, is_unique: 1 });
    expect(getItemDef(db, 'iron_ore')).toMatchObject({ value: 9, is_unique: 1 });
    expect(listItemDefs(db)).toHaveLength(1);
  });
  it('removes a def', () => {
    const db = freshDb();
    defineItem(db, ore);
    removeItemDef(db, 'iron_ore');
    expect(getItemDef(db, 'iron_ore')).toBeUndefined();
  });
});
