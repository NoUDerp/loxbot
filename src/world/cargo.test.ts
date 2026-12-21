import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import { setCarryLimitKg, setFuelItemId, setRespawnLocationId } from '../db/repositories/config.js';
import { createCorpse } from '../db/repositories/corpses.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { defineItem, removeItemDef } from '../db/repositories/itemDefs.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, setImprisoned, setPlayerLocation } from '../db/repositories/players.js';
import { setRecipe } from '../db/repositories/recipes.js';
import { setRecipeItem } from '../db/repositories/recipeItems.js';
import { removeShipSpec, setShipSpec } from '../db/repositories/shipSpecs.js';
import { upsertShopItem } from '../db/repositories/shopItems.js';
import { createRoute, setRouteCharterFuelCost } from '../db/repositories/transitRoutes.js';
import { createTransit } from '../db/repositories/transits.js';
import { applySchema } from '../db/schema.js';
import type { Holder, MovementDeps } from '../types.js';
import { cargoShips, moveCargo, settleItemType } from './cargo.js';
import { beginCharter, ownedShips } from './charter.js';
import { craft } from './crafting.js';
import { killPlayer } from './death.js';
import { markWanted } from './law.js';
import { dropInstance, giveItem, takeItem } from './inventory.js';
import { sell } from './market.js';
import { giveOne, stealItem } from './trading.js';

// A ship's hold (2026-12-21): 5 kg ore, a 100 kg pack, a 200 kg hold; one starport in the world.
let db: Database.Database;
let ship: number;
const me: Holder = { type: 'player', id: 'u1' };
const hold = (id = ship): Holder => ({ type: 'ship', id: String(id) });
const count = (h: Holder, itemId = 'ore') => getStack(db, h.type, h.id, itemId)?.quantity ?? 0;
const stack = (qty: number, itemId = 'ore') => ({ kind: 'stack' as const, itemId, qty });

beforeEach(() => {
  db = new Database(':memory:');
  applySchema(db);
  for (const id of ['port', 'field']) upsertLocation(db, { id, planet: 'P', place: id, name: id, now: 0 });
  starport('port');
  setRespawnLocationId(db, 'field');
  setCarryLimitKg(db, { base: 100, perEnergy: 0 });
  const item = (id: string, name: string, weight_g: number, kind = 'material', is_unique: 0 | 1 = 0) => defineItem(db, { id, name, description: '', rarity: 'common', value: 1, kind, is_unique, weight_g });
  item('ore', 'Ore', 5_000);
  item('feather', 'Feather', 0);
  item('fuel', 'Fuel', 1_000, 'fuel');
  item('anvil', 'Anvil', 60_000, 'gear', 1);
  item('scout', 'Scout', 1_000, 'ship', 1);
  setShipSpec(db, { item_id: 'scout', fuel_multiplier: 1, speed_multiplier: 1, hold_g: 200_000 });
  setFuelItemId(db, 'fuel');
  createPlayer(db, { userId: 'u1', characterName: 'Kes', species: 's', locationId: 'port', now: 0 });
  createPlayer(db, { userId: 'u2', characterName: 'Vael', species: 's', locationId: 'port', now: 0 });
  ship = createInstance(db, 'scout', 'player', 'u1', '[]');
});
function starport(id: string) {
  createRoute(db, { id, hub_location_id: id, dest_location_id: '', vehicle_channel_id: `${id}-veh`, flight_duration: 60_000, departure_interval: 600_000, boarding_window: 60_000, next_departure_at: 0 });
}

describe('ship names', () => {
  it('/charter and /cargo call a ship the same, though one of the name cannot fly (review)', () => {
    defineItem(db, { id: 'wreck', name: 'Scout', description: '', rarity: 'common', value: 1, kind: 'ship', is_unique: 1 });
    db.prepare('DELETE FROM item_instances').run();
    const [grounded, flies] = ['wreck', 'scout'].map((id) => createInstance(db, id, 'player', 'u1', '[]'));
    expect(cargoShips(db, 'u1').map((s) => [s.instanceId, s.label])).toEqual([[grounded, 'Scout'], [flies, 'Scout #2']]);
    expect(ownedShips(db, 'u1').map((s) => [s.instanceId, s.label])).toEqual([[flies, 'Scout #2']]);
  });
});

describe('moving cargo', () => {
  it('loads and unloads part of a stack, and a unique item with its history', () => {
    giveItem(db, me, 'ore', 8, 0);
    const anvil = createInstance(db, 'anvil', 'player', 'u1', '[]');
    expect(moveCargo(db, 'u1', ship, 'load', stack(5), 7)).toEqual({ ok: true, moved: [{ name: 'Ore', qty: 5 }], left: [] });
    expect(moveCargo(db, 'u1', ship, 'load', { kind: 'instance', instanceId: anvil }, 7)).toEqual({ ok: true, moved: [{ name: 'Anvil', qty: 1 }], left: [] });
    expect([count(me), count(hold())]).toEqual([3, 5]);
    expect(getInstance(db, anvil)).toMatchObject({ holder_type: 'ship', holder_id: String(ship), history: '[{"event":"loaded","at":7}]' });
    expect(moveCargo(db, 'u1', ship, 'unload', stack(2), 8).ok).toBe(true);
    expect(moveCargo(db, 'u1', ship, 'unload', { kind: 'instance', instanceId: anvil }, 8).ok).toBe(true);
    expect([count(me), count(hold())]).toEqual([5, 3]);
    expect(getInstance(db, anvil)).toMatchObject({ holder_type: 'player', holder_id: 'u1' });
  });
  it('everything: all but the ships, both ways', () => {
    giveItem(db, me, 'ore', 7, 0);
    giveItem(db, me, 'fuel', 3, 0);
    createInstance(db, 'anvil', 'player', 'u1', '[]');
    const second = createInstance(db, 'scout', 'player', 'u1', '[]');
    expect(moveCargo(db, 'u1', ship, 'load', 'everything', 1)).toEqual({ ok: true, moved: [{ name: 'Fuel', qty: 3 }, { name: 'Ore', qty: 7 }, { name: 'Anvil', qty: 1 }], left: [] });
    expect([getInstance(db, ship)?.holder_type, getInstance(db, second)?.holder_type]).toEqual(['player', 'player']);
    expect(moveCargo(db, 'u1', ship, 'unload', 'everything', 1).moved).toHaveLength(3);
    expect([count(me), count(me, 'fuel'), count(hold())]).toEqual([7, 3, 0]);
  });
  it('everything fills as far as it fits, says what stays, and loses nothing', () => {
    giveItem(db, me, 'ore', 50, 0); // 250 kg, for a 200 kg hold
    giveItem(db, me, 'feather', 2, 0);
    expect(moveCargo(db, 'u1', ship, 'load', 'everything', 1)).toEqual({ ok: true, moved: [{ name: 'Feather', qty: 2 }, { name: 'Ore', qty: 40 }], left: [{ name: 'Ore', qty: 10 }] });
    expect([count(me), count(hold())]).toEqual([10, 40]);
    // Back: 50 kg carried, room for 50 more.
    expect(moveCargo(db, 'u1', ship, 'unload', 'everything', 1)).toEqual({ ok: true, moved: [{ name: 'Feather', qty: 2 }, { name: 'Ore', qty: 10 }], left: [{ name: 'Ore', qty: 30 }] });
    expect([count(me), count(hold())]).toEqual([20, 30]);
  });
  it('all there is of one: as many as fit; fewer is all of them or none, with both weights', () => {
    giveItem(db, me, 'ore', 50, 0);
    expect(moveCargo(db, 'u1', ship, 'load', stack(49), 1)).toEqual({ ok: false, reason: "That's 245 kg, and the hold has room for 200 kg.", moved: [], left: [] });
    expect(moveCargo(db, 'u1', ship, 'load', stack(50), 1)).toEqual({ ok: true, moved: [{ name: 'Ore', qty: 40 }], left: [{ name: 'Ore', qty: 10 }] });
    expect(moveCargo(db, 'u1', ship, 'load', stack(1), 1).reason).toBe("That's 5 kg, and the hold has room for 0 kg.");
    expect(moveCargo(db, 'u1', ship, 'unload', stack(30), 1).reason).toBe("That's 150 kg, and you have room for 50 kg.");
  });
  it('refuses with nothing to move, no room for any, more than there are, and a ship', () => {
    expect(moveCargo(db, 'u1', ship, 'load', 'everything', 1).reason).toBe('You have nothing to load.');
    expect(moveCargo(db, 'u1', ship, 'unload', 'everything', 1).reason).toBe("The Scout's hold is empty.");
    giveItem(db, me, 'ore', 3, 0);
    expect(moveCargo(db, 'u1', ship, 'load', stack(4), 1).reason).toBe('You only have 3.');
    expect(moveCargo(db, 'u1', ship, 'unload', stack(1), 1).reason).toBe("That isn't in the hold.");
    const second = createInstance(db, 'scout', 'player', 'u1', '[]');
    expect(moveCargo(db, 'u1', ship, 'load', { kind: 'instance', instanceId: second }, 1).reason).toBe("A ship can't be loaded into a ship.");
    expect(moveCargo(db, 'u1', ship, 'load', { kind: 'instance', instanceId: ship }, 1).reason).toBe("A ship can't be loaded into a ship.");
    giveItem(db, hold(), 'ore', 40, 0);
    expect(moveCargo(db, 'u1', ship, 'load', 'everything', 1).reason).toBe('There is no room in the hold.');
    giveItem(db, me, 'ore', 20, 0);
    expect(moveCargo(db, 'u1', ship, 'unload', 'everything', 1).reason).toBe("You can't carry any of it.");
    expect([count(me), count(hold())]).toEqual([23, 40]);
  });
  it('only at a starport, with the ship on them, free to go; being wanted does not matter', () => {
    giveItem(db, me, 'ore', 1, 0);
    const why = () => moveCargo(db, 'u1', ship, 'load', stack(1), 1).reason;
    setPlayerLocation(db, 'u1', 'field');
    expect(why()).toBe("You must be at a starport to reach a ship's hold.");
    setPlayerLocation(db, 'u1', 'port');
    setImprisoned(db, 'u1', true);
    expect(why()).toBe("You can't reach a ship's hold while imprisoned.");
    setImprisoned(db, 'u1', false);
    createTransit(db, { user_id: 'u1', from_id: 'port', to_id: 'field', method: 'walk', depart_at: 0, arrive_at: 9 });
    expect(why()).toBe("You can't reach a ship's hold while travelling.");
    db.prepare('DELETE FROM transits').run();
    markWanted(db, { userId: 'u1', crime: 'theft', finable: 1, fine: 1, victimId: null }, 0);
    expect(why()).toBeUndefined();
    dropInstance(db, 'u1', ship, 1);
    expect(moveCargo(db, 'u1', ship, 'unload', stack(1), 1).reason).toBe("You don't have that ship with you.");
    expect(count(hold())).toBe(1);
  });
  it('a ship type with no spec has a hold of the usual size, so what is in it is never out of reach', () => {
    giveItem(db, me, 'ore', 4, 0);
    moveCargo(db, 'u1', ship, 'load', stack(4), 1);
    removeShipSpec(db, 'scout');
    expect(cargoShips(db, 'u1')).toEqual([{ instanceId: ship, name: 'Scout', label: 'Scout', holdG: 10_000_000 }]);
    expect(moveCargo(db, 'u1', ship, 'unload', stack(4), 1).ok).toBe(true);
  });
});

describe('the cargo stays with the ship', () => {
  beforeEach(() => giveItem(db, hold(), 'ore', 30, 0));
  it('given or stolen: the new owner can take it out, and it never weighed on them', () => {
    giveItem(db, { type: 'player', id: 'u2' }, 'ore', 20, 0); // a full pack
    expect(giveOne(db, 'u1', 'u2', { kind: 'instance', instanceId: ship }, 1).ok).toBe(true);
    expect(moveCargo(db, 'u1', ship, 'unload', stack(1), 1).ok).toBe(false);
    expect(stealItem(db, 'u1', 'u2', { kind: 'instance', instanceId: ship }, 1).ok).toBe(true);
    expect(moveCargo(db, 'u1', ship, 'unload', stack(1), 1).ok).toBe(true);
  });
  it('dropped, or left on a corpse', () => {
    dropInstance(db, 'u1', ship, 1);
    expect(count(hold())).toBe(30);
    db.prepare("UPDATE item_instances SET holder_type = 'player', holder_id = 'u1'").run();
    killPlayer(db, 'u1', 1);
    expect(getInstance(db, ship)?.holder_type).toBe('corpse');
    expect(count(hold())).toBe(30);
  });
});

describe('a ship that is removed leaves its cargo with whatever held it', () => {
  beforeEach(() => giveItem(db, hold(), 'ore', 30, 0));
  it('taken by a GM: into the pack, even over the limit; an empty one goes first', () => {
    const second = createInstance(db, 'scout', 'player', 'u1', '[]');
    takeItem(db, me, 'scout', 1);
    expect([!!getInstance(db, ship), !!getInstance(db, second)]).toEqual([true, false]);
    giveItem(db, me, 'ore', 2, 0);
    takeItem(db, me, 'scout', 1);
    expect([count(me), count(hold())]).toEqual([32, 0]);
  });
  it.each([
    ['its type removed', () => removeItemDef(db, 'scout')],
    ['its type made something else', () => defineItem(db, { id: 'scout', name: 'Scout', description: '', rarity: 'common', value: 1, kind: 'gear', is_unique: 1 })],
  ])('%s: into the pack, onto the ground, or into the remains', (_how, change) => {
    const others: [number, Holder][] = [];
    const id = createCorpse(db, { location_id: 'field', owner_id: 'u2', died_at: 0 });
    for (const h of [{ type: 'location', id: 'field' }, { type: 'corpse', id: String(id) }] as Holder[]) {
      const s = createInstance(db, 'scout', h.type, h.id, '[]');
      giveItem(db, hold(s), 'ore', 4, 0);
      others.push([s, h]);
    }
    const crate = createInstance(db, 'anvil', 'ship', String(ship), '[]');
    settleItemType(db, 'scout');
    expect(count(hold())).toBe(30); // still a ship: nothing happens
    change();
    settleItemType(db, 'scout');
    expect([count(me), count(hold())]).toEqual([30, 0]);
    expect(getInstance(db, crate)).toMatchObject({ holder_type: 'player', holder_id: 'u1' });
    for (const [s, h] of others) expect([count(h), count(hold(s))]).toEqual([4, 0]);
  });
  it("a recipe or a shop can't use one up while it's loaded, but takes an empty one", () => {
    setRecipe(db, { id: 'scrap', name: 'Scrap', required_biome: null });
    setRecipeItem(db, 'scrap', 'input', 'scout', 1);
    setRecipeItem(db, 'scrap', 'output', 'feather', 1);
    upsertShopItem(db, { location_id: 'port', item_id: 'scout', buy_price: 0, sell_price: 9, stock: 0, max_stock: 9, restock_rate: 0, last_update_at: 0 });
    expect(craft(db, 'u1', 'scrap', 1)).toEqual({ ok: false, reason: "Empty the Scout's hold first." });
    expect(sell(db, 'u1', 'scout', 1, 1)).toEqual({ ok: false, reason: "Empty the Scout's hold first." });
    expect([!!getInstance(db, ship), count(hold())]).toEqual([true, 30]);
    createInstance(db, 'scout', 'player', 'u1', '[]');
    expect(craft(db, 'u1', 'scrap', 1).ok).toBe(true);
    expect(getInstance(db, ship)).toBeTruthy();
  });
});

describe('charter fuel (2026-12-21)', () => {
  const deps = (): MovementDeps => ({ db, now: () => 1000, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} });
  beforeEach(() => { starport('field'); setRouteCharterFuelCost(db, 'port', 10); });
  it.each([
    [12, 25, 2, 25],
    [10, 0, 0, 0],
    [4, 25, 0, 19],
    [0, 25, 0, 15],
  ])("with %i in the hold and %i carried: that ship's hold first, then the pack", async (inHold, carried, holdAfter, packAfter) => {
    if (inHold) giveItem(db, hold(), 'fuel', inHold, 0);
    if (carried) giveItem(db, me, 'fuel', carried, 0);
    expect((await beginCharter(deps(), 'u1', 'field', ship)).ok).toBe(true);
    expect([count(hold(), 'fuel'), count(me, 'fuel')]).toEqual([holdAfter, packAfter]);
  });
  it("too little in both together burns none; another ship's fuel doesn't count", async () => {
    const second = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, hold(second), 'fuel', 50, 0);
    giveItem(db, hold(), 'fuel', 4, 0);
    giveItem(db, me, 'fuel', 5, 0);
    expect(await beginCharter(deps(), 'u1', 'field', ship)).toEqual({ ok: false, reason: 'Not enough fuel (need 10).' });
    expect([count(hold(), 'fuel'), count(me, 'fuel')]).toEqual([4, 5]);
  });
});
