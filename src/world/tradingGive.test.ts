import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { addBalance, createPlayer, getBalance, setPlayerLocation } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { giveCredits, giveOne, tradeItemWorth } from './trading.js';
import { getFamiliarity } from './familiarity.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'sq', name: 'Square', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1 });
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

  it("a give counts its worth, both ways, even to someone who hasn't written (2026-12-21)", () => {
    const db = world();
    defineItem(db, { id: 'cell', name: 'Power Cell', description: '', rarity: 'common', value: 100, kind: 'material', is_unique: 0 });
    giveItem(db, { type: 'player', id: 'a' }, 'cell', 3, 0);
    giveOne(db, 'a', 'b', { kind: 'stack', itemId: 'cell', qty: 1 }, 1_000);
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a')]).toEqual([2, 2]);
    giveOne(db, 'a', 'b', { kind: 'stack', itemId: 'cell', qty: 2 }, 2_000); // worth 200
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a')]).toEqual([6, 6]);
    // A give that fails counts for nothing.
    expect(giveOne(db, 'a', 'b', { kind: 'stack', itemId: 'cell', qty: 5 }, 3_000).ok).toBe(false);
    expect(getFamiliarity(db, 'a', 'b')).toBe(6);
  });

  it('past the hourly cap a gift still goes through; only the knowing stops (2026-12-21)', () => {
    const db = world();
    addBalance(db, 'a', 1_200 - getBalance(db, 'a'));
    const b0 = getBalance(db, 'b');
    expect(giveCredits(db, 'a', 'b', 600, 1_000).ok).toBe(true);
    expect(giveCredits(db, 'a', 'b', 600, 61_000).ok).toBe(true);
    expect([getBalance(db, 'a'), getBalance(db, 'b') - b0]).toEqual([0, 1_200]);
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a')]).toEqual([12, 12]);
  });

  it('tradeItemWorth: value times quantity; a unique item its value; unknown or below 0 counts as 0', () => {
    const db = world();
    defineItem(db, { id: 'junk', name: 'Junk', description: '', rarity: 'common', value: -40, kind: 'material', is_unique: 0 });
    const sword = createInstance(db, 'sword', 'player', 'a', '[]');
    expect(tradeItemWorth(db, { kind: 'stack', itemId: 'ore', qty: 7 })).toBe(7);
    expect(tradeItemWorth(db, { kind: 'instance', instanceId: sword })).toBe(50);
    expect(tradeItemWorth(db, { kind: 'stack', itemId: 'nothing', qty: 3 })).toBe(0);
    expect(tradeItemWorth(db, { kind: 'instance', instanceId: 999 })).toBe(0);
    expect(tradeItemWorth(db, { kind: 'stack', itemId: 'junk', qty: 2 })).toBe(0);
  });
});
