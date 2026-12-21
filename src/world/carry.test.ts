import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { getCarryLimitKg, setCarryLimitKg } from '../db/repositories/config.js';
import { getStack, setStackQuantity } from '../db/repositories/inventoryStacks.js';
import { defineItem, getItemDef, removeItemDef } from '../db/repositories/itemDefs.js';
import { createInstance } from '../db/repositories/itemInstances.js';
import { createPlayer } from '../db/repositories/players.js';
import { getShipSpec, setShipSpec } from '../db/repositories/shipSpecs.js';
import { carryLimit, howManyFit, ifCarried, kg, tooHeavy, unitWeight, weightOf } from './carry.js';
import { adjustMood } from './mood.js';

// Carry weight (2026-12-21): one limit per character, in kg, however an item reaches them. Grams inside.
const pack = { type: 'player', id: 'u1' } as const;
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 's', locationId: 'L', now: 0 });
  createPlayer(db, { userId: 'u2', characterName: 'Doran', species: 's', locationId: 'L', now: 0 });
  const item = (id: string, weight_g?: number, over: { kind?: string; is_unique?: 0 | 1 } = {}) =>
    defineItem(db, { id, name: id, description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, ...over, ...(weight_g === undefined ? {} : { weight_g }) });
  item('ore', 5000);
  item('dust', 100);
  item('feather', 0);
  item('crate', 50_000);
  item('sack', 40_000);
  const hold = (id: string, n: number, who = 'u1') => setStackQuantity(db, 'player', who, id, n);
  return { db, item, hold };
}

describe('what a character can carry', () => {
  it('200 kg, and 2 kg more for each point of Energy', () => {
    const { db } = world();
    expect(carryLimit(db, 'u1')).toBe(300_000); // a new character's Energy is 50
    adjustMood(db, 'u1', { energy: -100 });
    expect(carryLimit(db, 'u1')).toBe(200_000);
    adjustMood(db, 'u1', { energy: 100 });
    expect(carryLimit(db, 'u1')).toBe(400_000);
  });
  it("a world's own numbers, either or both", () => {
    const { db } = world();
    expect(getCarryLimitKg(db)).toEqual({ base: 200, perEnergy: 2 });
    setCarryLimitKg(db, { base: 80 });
    expect(carryLimit(db, 'u1')).toBe(180_000);
    setCarryLimitKg(db, { perEnergy: 0 });
    expect(carryLimit(db, 'u1')).toBe(80_000);
    expect(getCarryLimitKg(db)).toEqual({ base: 80, perEnergy: 0 });
    // One that makes no sense is as if it were never set.
    setCarryLimitKg(db, { base: -1, perEnergy: NaN });
    expect(getCarryLimitKg(db)).toEqual({ base: 200, perEnergy: 2 });
  });
});

describe('weights', () => {
  it('1 kg unless set; a ship and a deleted item type weigh nothing', () => {
    const { db, item } = world();
    item('rock');
    item('scout', 9_000_000, { kind: 'ship', is_unique: 1 });
    expect(['rock', 'ore', 'scout', 'nothing'].map((i) => unitWeight(db, i))).toEqual([1000, 5000, 0, 0]);
  });
  it('a pack is its stacks and its unique items', () => {
    const { db, item, hold } = world();
    item('relic', 7000, { is_unique: 1 });
    item('scout', 9_000_000, { kind: 'ship', is_unique: 1 });
    hold('ore', 3);
    createInstance(db, 'relic', 'player', 'u1', '[]');
    createInstance(db, 'scout', 'player', 'u1', '[]');
    expect(weightOf(db, pack)).toBe(22_000);
    removeItemDef(db, 'ore');
    expect(weightOf(db, pack)).toBe(7000);
  });
  it('adds up exactly: thirty at 0.1 kg are 3 kg', () => {
    const { db, hold } = world();
    setCarryLimitKg(db, { base: 3, perEnergy: 0 });
    expect(howManyFit(db, 'u1', 'dust', 99)).toBe(30);
    hold('dust', 30);
    expect(weightOf(db, pack)).toBe(3000);
    expect(howManyFit(db, 'u1', 'dust', 1)).toBe(0);
  });
  it('redefining an item keeps its weight when none is given', () => {
    const { db, item } = world();
    item('ore');
    expect(getItemDef(db, 'ore')?.weight_g).toBe(5000);
    item('ore', 0);
    expect(getItemDef(db, 'ore')?.weight_g).toBe(0);
  });
});

describe('howManyFit', () => {
  it('as many whole items as there is room for, never more than asked', () => {
    const { db, hold } = world();
    hold('dust', 2880); // 288 kg: 12 left
    expect(howManyFit(db, 'u1', 'ore', 40)).toBe(2);
    expect(howManyFit(db, 'u1', 'ore', 1)).toBe(1);
  });
  it('over the limit: nothing that weighs, anything that does not', () => {
    const { db, hold } = world();
    hold('ore', 100);
    expect(howManyFit(db, 'u1', 'dust', 5)).toBe(0);
    expect(howManyFit(db, 'u1', 'feather', 5)).toBe(5);
  });
});

describe('kg', () => {
  it.each([[12_000, '12 kg'], [50, '0.05 kg'], [2500, '2.5 kg'], [1_240_000, '1,240 kg'], [0, '0 kg']])('%i g is %s', (g, said) => {
    expect(kg(g)).toBe(said);
  });
  it('a refusal gives the sum, and never less than no room', () => {
    expect(tooHeavy(50_000, 12_000)).toBe("That's 50 kg, and you have room for 12 kg.");
    expect(tooHeavy(50_000, -3000)).toBe("That's 50 kg, and you have room for 0 kg.");
  });
});

describe('ifCarried', () => {
  const swap = (db: Database.Database, out: [string, number] | null, into: [string, number], who = 'u1') => ifCarried(db, [who], () => {
    if (out) setStackQuantity(db, 'player', who, out[0], (getStack(db, 'player', who, out[0])?.quantity ?? 0) - out[1]);
    setStackQuantity(db, 'player', who, into[0], (getStack(db, 'player', who, into[0])?.quantity ?? 0) + into[1]);
    return { ok: true } as { ok: boolean; reason?: string };
  }, (userId, adds, room) => ({ ok: false, reason: `${userId}: ${tooHeavy(adds, room)}` }));

  it('undoes a hand-over that is too heavy, and says why', () => {
    const { db, hold } = world();
    hold('dust', 2880);
    expect(swap(db, null, ['crate', 1])).toEqual({ ok: false, reason: "u1: That's 50 kg, and you have room for 12 kg." });
    expect(getStack(db, 'player', 'u1', 'crate')).toBeUndefined();
  });
  it('exactly at the limit is fine', () => {
    const { db, hold } = world();
    hold('crate', 5);
    expect(swap(db, null, ['crate', 1]).ok).toBe(true);
    expect(swap(db, null, ['dust', 1]).ok).toBe(false);
  });
  it('someone over the limit may swap for something lighter, or as heavy', () => {
    const { db, hold } = world();
    hold('crate', 10);
    expect(swap(db, ['crate', 1], ['sack', 1]).ok).toBe(true);
    expect(swap(db, ['crate', 1], ['crate', 1]).ok).toBe(true);
    expect(swap(db, ['sack', 1], ['crate', 1]).ok).toBe(false);
    expect(getStack(db, 'player', 'u1', 'sack')?.quantity).toBe(1);
  });
  it('checks everyone named, and passes on a refusal of the hand-over itself', () => {
    const { db } = world();
    const give = (who: string[]) => ifCarried(db, who, () => { setStackQuantity(db, 'player', 'u2', 'crate', 9); return { ok: true, who: '' }; }, (who2) => ({ ok: false, who: who2 }));
    expect(give(['u1', 'u2'])).toEqual({ ok: false, who: 'u2' });
    expect(getStack(db, 'player', 'u2', 'crate')).toBeUndefined();
    expect(ifCarried(db, ['u1'], () => ({ ok: false }), () => ({ ok: true }))).toEqual({ ok: false });
  });
  it('an error undoes it too, and is not swallowed', () => {
    const { db } = world();
    expect(() => ifCarried(db, ['u1'], () => { setStackQuantity(db, 'player', 'u1', 'dust', 1); throw new Error('no'); }, () => ({ ok: false }))).toThrow('no');
    expect(getStack(db, 'player', 'u1', 'dust')).toBeUndefined();
  });
});

describe('a world from before this', () => {
  it("opens with its items at 1 kg and its ships' holds at 10,000 kg", () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE item_defs (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', rarity TEXT NOT NULL DEFAULT 'common',
      value INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'material', is_unique INTEGER NOT NULL DEFAULT 0, max_stack INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE ship_specs (item_id TEXT PRIMARY KEY, fuel_multiplier REAL NOT NULL, speed_multiplier REAL NOT NULL);
      INSERT INTO item_defs (id, name, max_stack) VALUES ('ore', 'Ore', 5);
      INSERT INTO ship_specs VALUES ('scout', 1, 1);`);
    applySchema(db);
    applySchema(db);
    expect(getItemDef(db, 'ore')).toMatchObject({ name: 'Ore', weight_g: 1000 });
    expect(getShipSpec(db, 'scout')).toMatchObject({ hold_g: 10_000_000 });
    // And takes new items, though the old column is still there.
    defineItem(db, { id: 'x', name: 'X', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
    expect(getItemDef(db, 'x')?.weight_g).toBe(1000);
  });
  it('a ship type keeps its hold when it is set again without one', () => {
    const { db } = world();
    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 1, speed_multiplier: 1 });
    expect(getShipSpec(db, 'scout')?.hold_g).toBe(10_000_000);
    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 1, speed_multiplier: 1, hold_g: 500_000 });
    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 2, speed_multiplier: 1 });
    expect(getShipSpec(db, 'scout')).toMatchObject({ fuel_multiplier: 2, hold_g: 500_000 });
  });
});
