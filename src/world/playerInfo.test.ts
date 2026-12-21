import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import { defineItem, removeItemDef } from '../db/repositories/itemDefs.js';
import { createInstance } from '../db/repositories/itemInstances.js';
import { createPlayer } from '../db/repositories/players.js';
import { setShipSpec } from '../db/repositories/shipSpecs.js';
import { applySchema } from '../db/schema.js';
import { giveItem } from './inventory.js';
import { cargoText, inventoryText, movedText } from './playerInfo.js';

// /inventory and /cargo view with their weights (2026-12-21).
let db: Database.Database;
const me = { type: 'player' as const, id: 'u1' };
const hold = (id: number) => ({ type: 'ship' as const, id: String(id) });
beforeEach(() => {
  db = new Database(':memory:');
  applySchema(db);
  const item = (id: string, name: string, weight_g: number, kind = 'material', is_unique: 0 | 1 = 0, rarity = 'common') => defineItem(db, { id, name, description: '', rarity, value: 1, kind, is_unique, weight_g });
  item('iron', 'Iron Ore', 5_000);
  item('medkit', 'Medkit', 2_000);
  item('scout', 'Scout', 9_000, 'ship', 1, 'rare');
  item('saw', 'Saw', 1_250, 'gear', 1);
  setShipSpec(db, { item_id: 'scout', fuel_multiplier: 1, speed_multiplier: 1 });
  createPlayer(db, { userId: 'u1', characterName: 'Kes', species: 's', locationId: 'loc', now: 0 });
});

describe('/inventory', () => {
  it("lists what they carry with its weight, the limit, and each ship's hold", () => {
    giveItem(db, me, 'iron', 40, 0);
    giveItem(db, me, 'medkit', 6, 0);
    const ship = createInstance(db, 'scout', 'player', 'u1', '[]');
    createInstance(db, 'saw', 'player', 'u1', '[]');
    giveItem(db, hold(ship), 'iron', 248, 0);
    expect(inventoryText(db, 'u1').split('\n')).toEqual([
      '🎒 **Inventory**: 213.25 of 300 kg',
      '• Iron Ore ×40 _(common)_ · 200 kg',
      '• Medkit ×6 _(common)_ · 12 kg',
      '• Scout _(rare, unique)_ · hold 1,240 of 10,000 kg',
      '• Saw _(common, unique)_ · 1.25 kg',
    ]);
  });
  it('an empty pack says what they can carry', () => {
    expect(inventoryText(db, 'u1')).toBe('Your pack is empty. You can carry 300 kg.');
    expect(inventoryText(db, 'u2')).toBe('You need to /register a character first.');
  });
  it('fits one message however much they carry, and says how many kinds are missing', () => {
    for (let i = 0; i < 200; i++) {
      defineItem(db, { id: `k${i}`, name: `A Rather Long Item Name ${i}`, description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, weight_g: 10 });
      giveItem(db, me, `k${i}`, 1, 0);
    }
    const text = inventoryText(db, 'u1');
    expect(text.length).toBeLessThan(2_000);
    const shown = text.split('\n').filter((l) => l.startsWith('•')).length;
    expect(text.split('\n').at(-1)).toBe(`…and ${200 - shown} more`);
  });
});

describe('/cargo view', () => {
  it('lists each hold', () => {
    const [a] = [createInstance(db, 'scout', 'player', 'u1', '[]'), createInstance(db, 'scout', 'player', 'u1', '[]')];
    giveItem(db, hold(a), 'iron', 3, 0);
    createInstance(db, 'saw', 'ship', String(a), '[]');
    expect(cargoText(db, 'u1').split('\n')).toEqual([
      '🚀 **Scout**: 16.25 of 10,000 kg',
      '• Iron Ore ×3 _(common)_ · 15 kg',
      '• Saw _(common, unique)_ · 1.25 kg',
      '🚀 **Scout #2**: 0 of 10,000 kg',
      '• Nothing in the hold',
    ]);
  });
  it('without a ship, or a character', () => {
    expect(cargoText(db, 'u1')).toBe('You do not own a ship.');
    expect(cargoText(db, 'u2')).toBe('You need to /register a character first.');
  });
  it('names what no longer exists by its id, weighing nothing', () => {
    const a = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, hold(a), 'iron', 3, 0);
    removeItemDef(db, 'iron');
    expect(cargoText(db, 'u1')).toBe('🚀 **Scout**: 0 of 10,000 kg\n• iron ×3 _(common)_ · 0 kg');
  });
  it('with full holds, still shows every ship, in one message', () => {
    const ships = [1, 2, 3].map(() => createInstance(db, 'scout', 'player', 'u1', '[]'));
    for (let i = 0; i < 100; i++) {
      defineItem(db, { id: `k${i}`, name: `A Rather Long Item Name ${i}`, description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, weight_g: 10 });
      for (const s of ships) giveItem(db, hold(s), `k${i}`, 1, 0);
    }
    const text = cargoText(db, 'u1');
    expect(text.length).toBeLessThan(2_000);
    expect(text.match(/🚀/gu)).toHaveLength(3);
    expect(text.match(/…and \d+ more/g)).toHaveLength(3);
  });
});

describe('what a move says', () => {
  const ore = (qty: number) => ({ name: 'Ore', qty });
  it.each([
    ['load', { moved: [ore(20)], left: [] }, 'Loaded onto your Scout: 20× Ore.'],
    ['load', { moved: [{ name: 'Saw', qty: 1 }, ore(40)], left: [ore(10)] }, 'Loaded onto your Scout: Saw, 40× Ore. No room in the hold for the rest: 10× Ore.'],
    ['unload', { moved: [ore(10)], left: [ore(30)] }, "Unloaded from your Scout: 10× Ore. Too heavy to carry, so still in the hold: 30× Ore."],
  ] as const)('%s %j', (dir, r, text) => {
    expect(movedText(dir, 'Scout', { ok: true, moved: [...r.moved], left: [...r.left] })).toBe(text);
  });
  it('fits one message however many kinds', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ name: `A Rather Long Item Name ${i}`, qty: 2 }));
    const text = movedText('load', 'Scout', { ok: true, moved: many, left: many });
    expect(text.length).toBeLessThan(2_000);
    expect(text.match(/…and \d+ more/g)).toHaveLength(2);
  });
});
