import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { executeTrade } from './trading.js';
import { exchangeGain, getFamiliarity } from './familiarity.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'sq', name: 'Square', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
  defineItem(db, { id: 'gem', name: 'Gem', description: '', rarity: 'rare', value: 9, kind: 'material', is_unique: 0 });
  defineItem(db, { id: 'sword', name: 'Sword', description: '', rarity: 'rare', value: 50, kind: 'gear', is_unique: 1 });
  createPlayer(db, { userId: 'a', characterName: 'A', species: 's', locationId: 'loc1', now: 0 });
  createPlayer(db, { userId: 'b', characterName: 'B', species: 's', locationId: 'loc1', now: 0 });
  return db;
}

describe('executeTrade', () => {
  it('atomically swaps give for want with traded history', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'a' }, 'ore', 5, 0);
    const sword = createInstance(db, 'sword', 'player', 'b', '[]');
    const r = executeTrade(db, 'a', 'b', [{ kind: 'stack', itemId: 'ore', qty: 5 }], [{ kind: 'instance', instanceId: sword }], 7);
    expect(r.ok).toBe(true);
    expect(getStack(db, 'player', 'b', 'ore')?.quantity).toBe(5);
    expect(getStack(db, 'player', 'a', 'ore')).toBeUndefined();
    expect(getInstance(db, sword)).toMatchObject({ holder_type: 'player', holder_id: 'a' });
    expect(JSON.parse(getInstance(db, sword)!.history)).toEqual([{ event: 'traded', at: 7 }]);
    // Both agreed to it: they come to know each other by what went both ways, 5 ore and a sword (2026-12-21).
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a')]).toEqual([exchangeGain(5 + 50), exchangeGain(5 + 50)]);
    expect(exchangeGain(5 + 50)).toBe(1);
  });
  it('a valuable trade counts for more: the worth of both sides (2026-12-21)', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'a' }, 'gem', 30, 0); // 270
    const sword = createInstance(db, 'sword', 'player', 'b', '[]'); // 50
    expect(executeTrade(db, 'a', 'b', [{ kind: 'stack', itemId: 'gem', qty: 30 }], [{ kind: 'instance', instanceId: sword }], 7).ok).toBe(true);
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a')]).toEqual([6, 6]);
  });
  it('past the hourly cap a trade still goes through; only the knowing stops (2026-12-21, review)', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'a' }, 'gem', 140, 0); // 9 each
    giveItem(db, { type: 'player', id: 'b' }, 'ore', 2, 0);
    const trade = (now: number) => executeTrade(db, 'a', 'b', [{ kind: 'stack', itemId: 'gem', qty: 70 }], [{ kind: 'stack', itemId: 'ore', qty: 1 }], now);
    expect(trade(1_000).ok).toBe(true); // 631: +12
    expect(trade(2_000).ok).toBe(true); // within the hour: done, no closer
    expect([getStack(db, 'player', 'b', 'gem')?.quantity, getStack(db, 'player', 'a', 'ore')?.quantity]).toEqual([140, 2]);
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a')]).toEqual([12, 12]);
  });

  it('rejects and moves nothing when the target lacks a wanted item', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'a' }, 'ore', 5, 0);
    // b has no gem
    const r = executeTrade(db, 'a', 'b', [{ kind: 'stack', itemId: 'ore', qty: 5 }], [{ kind: 'stack', itemId: 'gem', qty: 1 }], 7);
    expect(getFamiliarity(db, 'a', 'b')).toBe(0); // a refused trade counts for nothing
    expect(r.ok).toBe(false);
    expect(getStack(db, 'player', 'a', 'ore')?.quantity).toBe(5); // unchanged — atomic
    expect(getStack(db, 'player', 'b', 'ore')).toBeUndefined();
  });
  it('rejects and moves nothing when the proposer lacks an offered item', () => {
    const db = world();
    giveItem(db, { type: 'player', id: 'b' }, 'gem', 1, 0);
    const r = executeTrade(db, 'a', 'b', [{ kind: 'stack', itemId: 'ore', qty: 5 }], [{ kind: 'stack', itemId: 'gem', qty: 1 }], 7);
    expect(getFamiliarity(db, 'a', 'b')).toBe(0); // a refused trade counts for nothing
    expect(r.ok).toBe(false);
    expect(getStack(db, 'player', 'b', 'gem')?.quantity).toBe(1); // unchanged
  });
});
