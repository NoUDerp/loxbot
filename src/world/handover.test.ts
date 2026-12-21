import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import { setCarryLimitKg, setRespawnLocationId } from '../db/repositories/config.js';
import { createCorpse, getCorpse } from '../db/repositories/corpses.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { lastStealAt } from '../db/repositories/theftLog.js';
import { applySchema } from '../db/schema.js';
import type { Holder } from '../types.js';
import { lootItem } from './death.js';
import { getFamiliarity, noteActivity } from './familiarity.js';
import { giveItem, pickUpInstance, pickUpStack } from './inventory.js';
import { attemptSteal, executeTrade, giveOne, stealItem } from './trading.js';

// Every way one item changes hands checks what the taker can carry (2026-12-21): 5 kg ore, a 100 kg limit.
let db: Database.Database;
const player = (id: string): Holder => ({ type: 'player', id });
const ground: Holder = { type: 'location', id: 'dock' };
const ore = (h: Holder) => getStack(db, h.type, h.id, 'ore')?.quantity ?? 0;
const stack = (qty: number, itemId = 'ore') => ({ kind: 'stack' as const, itemId, qty });

beforeEach(() => {
  db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'P', place: 'dock', name: 'Dock', now: 0 });
  setRespawnLocationId(db, 'dock');
  setCarryLimitKg(db, { base: 100, perEnergy: 0 });
  const item = (id: string, name: string, weight_g: number, is_unique: 0 | 1 = 0) => defineItem(db, { id, name, description: '', rarity: 'common', value: 1, kind: is_unique ? 'gear' : 'material', is_unique, weight_g });
  item('ore', 'Ore', 5_000);
  item('feather', 'Feather', 0);
  item('anvil', 'Anvil', 60_000, 1);
  createPlayer(db, { userId: 'a', characterName: 'Kes', species: 's', locationId: 'dock', now: 0 });
  createPlayer(db, { userId: 'b', characterName: 'Va*el', species: 's', locationId: 'dock', now: 0 });
});

describe('picking up', () => {
  it('all there is: as many as fit, and the rest stays', () => {
    giveItem(db, ground, 'ore', 40, 0);
    expect(pickUpStack(db, 'a', 'ore', 40)).toEqual({ ok: true, qty: 20, left: 20 });
    expect([ore(player('a')), ore(ground)]).toEqual([20, 20]);
  });
  it('fewer than there are is a number they meant: all of them or none', () => {
    giveItem(db, ground, 'ore', 40, 0);
    expect(pickUpStack(db, 'a', 'ore', 39)).toEqual({ ok: false, reason: "That's 195 kg, and you have room for 100 kg." });
    expect([ore(player('a')), ore(ground)]).toEqual([0, 40]);
    expect(pickUpStack(db, 'a', 'ore', 19)).toEqual({ ok: true, qty: 19, left: 0 });
    // Full now: what stays is said, whatever number they gave.
    expect(pickUpStack(db, 'a', 'ore', 1)).toEqual({ ok: true, qty: 1, left: 20 });
  });
  it('refuses when not even one fits', () => {
    giveItem(db, player('a'), 'ore', 20, 0);
    giveItem(db, ground, 'ore', 3, 0);
    expect(pickUpStack(db, 'a', 'ore', 3)).toEqual({ ok: false, reason: "That's 15 kg, and you have room for 0 kg." });
    expect(ore(ground)).toBe(3);
  });
  it('refuses more than there are, and says how many there are', () => {
    giveItem(db, ground, 'ore', 3, 0);
    expect(pickUpStack(db, 'a', 'ore', 4)).toEqual({ ok: false, reason: 'There are only 3.' });
    expect(pickUpStack(db, 'a', 'feather', 1)).toEqual({ ok: false, reason: "It isn't here any more." });
  });
  it('someone over the limit can still take what weighs nothing', () => {
    giveItem(db, player('a'), 'ore', 30, 0);
    giveItem(db, ground, 'feather', 9, 0);
    expect(pickUpStack(db, 'a', 'feather', 9)).toEqual({ ok: true, qty: 9, left: 0 });
  });
  it('a unique item too heavy stays where it lies, its history unmarked', () => {
    giveItem(db, player('a'), 'ore', 9, 0);
    const id = createInstance(db, 'anvil', 'location', 'dock', '[]');
    expect(pickUpInstance(db, 'a', id, 5)).toEqual({ ok: false, reason: "That's 60 kg, and you have room for 55 kg." });
    expect(getInstance(db, id)).toMatchObject({ holder_type: 'location', history: '[]' });
  });
});

describe('looting remains', () => {
  const corpse = () => createCorpse(db, { location_id: 'dock', owner_id: 'b', died_at: 0 });
  it('all there is: as many as fit, and the remains stay with the rest', () => {
    const id = corpse();
    giveItem(db, { type: 'corpse', id: String(id) }, 'ore', 40, 0);
    expect(lootItem(db, 'a', id, stack(40), 1)).toEqual({ ok: true, qty: 20, left: 20 });
    expect(ore({ type: 'corpse', id: String(id) })).toBe(20);
    expect(getCorpse(db, id)).toBeTruthy();
  });
  it('refuses fewer than all if they are too heavy, and a unique item', () => {
    const id = corpse();
    giveItem(db, { type: 'corpse', id: String(id) }, 'ore', 40, 0);
    const anvil = createInstance(db, 'anvil', 'corpse', String(id), '[]');
    giveItem(db, player('a'), 'ore', 9, 0);
    expect(lootItem(db, 'a', id, stack(39), 1)).toEqual({ ok: false, reason: "That's 195 kg, and you have room for 55 kg." });
    expect(lootItem(db, 'a', id, { kind: 'instance', instanceId: anvil }, 1)).toEqual({ ok: false, reason: "That's 60 kg, and you have room for 55 kg." });
    expect(getCorpse(db, id)).toBeTruthy();
  });
  it('the last of it still clears the remains', () => {
    const id = corpse();
    giveItem(db, { type: 'corpse', id: String(id) }, 'ore', 2, 0);
    expect(lootItem(db, 'a', id, stack(2), 1)).toEqual({ ok: true, qty: 2, left: 0 });
    expect(getCorpse(db, id)).toBeUndefined();
  });
});

describe('giving', () => {
  it("what they can't carry moves nothing, gives no numbers, and brings them no closer", () => {
    noteActivity(db, 'b', { channelId: 'dock', locationId: 'dock' }, 1_000);
    giveItem(db, player('a'), 'ore', 2, 0);
    giveItem(db, player('b'), 'ore', 19, 0);
    expect(giveOne(db, 'a', 'b', stack(2), 2_000)).toEqual({ ok: false, reason: "Va\\*el can't carry that." });
    expect([ore(player('a')), ore(player('b'))]).toEqual([2, 19]);
    expect(getFamiliarity(db, 'a', 'b')).toBe(0);
    expect(giveOne(db, 'a', 'b', stack(1), 2_000).ok).toBe(true); // to the limit exactly
  });
  it('someone over the limit can still give things away', () => {
    giveItem(db, player('a'), 'ore', 30, 0);
    expect(giveOne(db, 'a', 'b', stack(5), 1).ok).toBe(true);
  });
});

describe('trading', () => {
  it.each([['them', 'a', 'b', "Va\\*el can't carry that."], ['the one who offers', 'b', 'a', "Va\\*el can't carry that."]])('too heavy for %s: nothing moves, and it says who, with no numbers', (_who, giver, taker, reason) => {
    giveItem(db, player('a'), giver === 'a' ? 'ore' : 'feather', 21, 0);
    giveItem(db, player('b'), giver === 'b' ? 'ore' : 'feather', 21, 0);
    if (giver === 'b') db.prepare("UPDATE players SET character_name = CASE user_id WHEN 'a' THEN 'Va*el' ELSE 'Kes' END").run();
    expect(executeTrade(db, 'a', 'b', [stack(21, giver === 'a' ? 'ore' : 'feather')], [stack(21, giver === 'a' ? 'feather' : 'ore')], 1)).toEqual({ ok: false, reason });
    expect([ore(player(giver)), ore(player(taker))]).toEqual([21, 0]);
  });
  it('someone over the limit can swap something heavy for something lighter, not the other way', () => {
    giveItem(db, player('a'), 'ore', 30, 0);
    giveItem(db, player('b'), 'ore', 4, 0);
    const anvil = createInstance(db, 'anvil', 'player', 'a', '[]');
    expect(executeTrade(db, 'a', 'b', [{ kind: 'instance', instanceId: anvil }], [stack(4)], 1).ok).toBe(true);
    expect(executeTrade(db, 'b', 'a', [{ kind: 'instance', instanceId: anvil }], [stack(4)], 1)).toEqual({ ok: false, reason: "Kes can't carry that." });
    expect(getInstance(db, anvil)).toMatchObject({ holder_id: 'b' });
  });
});

describe('stealing', () => {
  it('too heavy to carry off: it stays with them, and the attempt still counts', () => {
    const anvil = createInstance(db, 'anvil', 'player', 'b', '[]');
    giveItem(db, player('a'), 'ore', 9, 0);
    expect(attemptSteal(db, 'a', 'b', 5, () => 0)).toEqual({ outcome: 'success' });
    expect(stealItem(db, 'a', 'b', { kind: 'instance', instanceId: anvil }, 6)).toEqual({ ok: false, reason: "it's too heavy to carry off." });
    expect(getInstance(db, anvil)).toMatchObject({ holder_id: 'b', history: '[]' });
    expect(lastStealAt(db, 'a')).toBe(5);
  });
});
