import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCarryLimitKg } from '../db/repositories/config.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { createInstance } from '../db/repositories/itemInstances.js';
import { createPlayer } from '../db/repositories/players.js';
import { getShipSpec } from '../db/repositories/shipSpecs.js';
import { applySchema } from '../db/schema.js';
import { giveItem } from '../world/inventory.js';

// The GM's side of weights and holds (2026-12-21), run as Discord runs it.
let db: Database.Database;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const { default: gm } = await import('./gm.js');

beforeEach(() => {
  db = new Database(':memory:');
  applySchema(db);
  createPlayer(db, { userId: 'u1', characterName: 'Kes', species: 's', locationId: 'dock', now: 0 });
});

async function run(group: string, sub: string, options: Record<string, unknown> = {}) {
  const said: string[] = [];
  const get = (k: string) => options[k] ?? null;
  await gm.execute({
    guildId: 'g1', channelId: 'dock', client: {}, guild: null, user: { id: 'gm' },
    member: { permissions: { has: () => true }, roles: { cache: new Map() } },
    options: { getSubcommandGroup: () => group, getSubcommand: () => sub, getString: get, getNumber: get, getInteger: get, getBoolean: get, getUser: () => ({ id: 'u1' }), getChannel: get },
    editReply: async (o: { content: string }) => { said.push(o.content); },
    followUp: async (o: { content: string; flags?: number }) => { more.push(o); },
  } as never);
  return said.at(-1);
}
let more: { content: string; flags?: number }[] = [];

type Opt = { name: string; min_value?: number; max_value?: number; required?: boolean; options?: Opt[] };
const option = (group: string, sub: string, name: string) => (gm.data.toJSON() as unknown as { options: Opt[] }).options
  .find((o) => o.name === group)!.options!.find((o) => o.name === sub)!.options?.find((o) => o.name === name);

describe('/gm item define', () => {
  it('takes a weight in kg, to 0.01; 1 kg if left out; no max-stack any more', async () => {
    expect(option('item', 'define', 'weight')).toMatchObject({ min_value: 0, max_value: 100_000 });
    expect(option('item', 'define', 'max-stack')).toBeUndefined();
    expect(await run('item', 'define', { id: 'ore', name: 'Ore', weight: 2.5 })).toBe('Item defined: Ore, 2.5 kg.');
    expect(getItemDef(db, 'ore')?.weight_g).toBe(2_500);
    await run('item', 'define', { id: 'ore', name: 'Ore', weight: 0.014 });
    expect(getItemDef(db, 'ore')?.weight_g).toBe(10);
    await run('item', 'define', { id: 'ore', name: 'Ore', weight: 0 });
    expect(getItemDef(db, 'ore')?.weight_g).toBe(0);
    expect(await run('item', 'define', { id: 'rag', name: 'Rag' })).toBe('Item defined: Rag, 1 kg.');
  });
  it('a redefine keeps all that is left out, so giving an item a weight changes nothing else (review)', async () => {
    await run('item', 'define', { id: 'ore', name: 'Ore', description: 'Raw and red.', rarity: 'rare', value: 50 });
    await run('item', 'define', { id: 'ore', name: 'Ore', weight: 5 });
    expect(getItemDef(db, 'ore')).toMatchObject({ description: 'Raw and red.', rarity: 'rare', value: 50, weight_g: 5_000 });
    await run('item', 'define', { id: 'ore', name: 'Ore', value: 0, rarity: 'common' });
    expect(getItemDef(db, 'ore')).toMatchObject({ description: 'Raw and red.', rarity: 'common', value: 0 });
  });
  it('a redefine keeps the weight, kind and uniqueness that are left out', async () => {
    await run('item', 'define', { id: 'scout', name: 'Scout', kind: 'ship', unique: true, weight: 9 });
    expect(await run('item', 'define', { id: 'scout', name: 'Scout II' })).toBe('Item defined: Scout II, a ship (weighs nothing).');
    expect(getItemDef(db, 'scout')).toMatchObject({ name: 'Scout II', kind: 'ship', is_unique: 1, weight_g: 9_000 });
    await run('item', 'define', { id: 'scout', name: 'Scout', kind: 'gear', unique: false, weight: 3 });
    expect(getItemDef(db, 'scout')).toMatchObject({ kind: 'gear', is_unique: 0, weight_g: 3_000 });
    await run('item', 'define', { id: 'new', name: 'New' });
    expect(getItemDef(db, 'new')).toMatchObject({ kind: 'material', is_unique: 0 });
  });
});

describe('/gm item list', () => {
  it('a list too long for one message goes on in more, for the GM alone (review)', async () => {
    for (let i = 0; i < 70; i++) await run('item', 'define', { id: `item-${i}`, name: `A Rather Long Item Name ${i}` });
    more = [];
    const first = await run('item', 'list');
    expect(more.length).toBeGreaterThan(0);
    for (const part of [first!, ...more.map((m) => m.content)]) expect(part.length).toBeLessThanOrEqual(2000);
    expect([first, ...more.map((m) => m.content)].join('\n').split('\n')).toHaveLength(70);
    expect(more.every((m) => m.flags === 64)).toBe(true);
  });
});

describe('a ship type that stops being one', () => {
  it.each([
    ['redefined as something else', () => run('item', 'define', { id: 'scout', name: 'Scout', kind: 'gear' })],
    ['removed', () => run('item', 'remove', { item: 'scout' })],
  ])('%s: the cargo goes to whoever holds the ship', async (_how, change) => {
    await run('item', 'define', { id: 'scout', name: 'Scout', kind: 'ship', unique: true });
    await run('item', 'define', { id: 'ore', name: 'Ore' });
    const ship = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, { type: 'ship', id: String(ship) }, 'ore', 7, 0);
    await run('item', 'define', { id: 'scout', name: 'Scout II' }); // still a ship
    expect(getStack(db, 'player', 'u1', 'ore')).toBeUndefined();
    await change();
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(7);
  });
});

describe('/gm item carry-limit', () => {
  it('sets either number or both, and shows them with neither', async () => {
    expect(await run('item', 'carry-limit')).toBe('Characters can carry 200 kg, plus 2 kg per point of Energy (300 kg at 50).');
    expect(await run('item', 'carry-limit', { base: 150 })).toBe('Characters can carry 150 kg, plus 2 kg per point of Energy (250 kg at 50).');
    expect(await run('item', 'carry-limit', { 'per-energy': 0.5 })).toBe('Characters can carry 150 kg, plus 0.5 kg per point of Energy (175 kg at 50).');
    await run('item', 'carry-limit', { base: 0, 'per-energy': 0 });
    expect(getCarryLimitKg(db)).toEqual({ base: 0, perEnergy: 0 });
    for (const name of ['base', 'per-energy']) expect(option('item', 'carry-limit', name)).toMatchObject({ min_value: 0, max_value: 100_000 });
  });
});

describe('/gm item give', () => {
  it('works over the limit, and says so without the numbers', async () => {
    await run('item', 'define', { id: 'ore', name: 'Ore', weight: 100 });
    expect(await run('item', 'give', { item: 'ore', qty: 3 })).toBe('Item given.');
    expect(await run('item', 'give', { item: 'ore', qty: 9 })).toBe("Item given. They now carry more than they can, so they can't take anything more until they're under their limit.");
    expect(getStack(db, 'player', 'u1', 'ore')?.quantity).toBe(12);
  });
});

describe('/gm ship spec', () => {
  it('takes a hold in kg, keeps it when left out, and refuses an item that is not unique', async () => {
    await run('item', 'define', { id: 'scout', name: 'Scout', kind: 'ship' });
    const spec = { item: 'scout', 'fuel-mult': 1, 'speed-mult': 2 };
    expect(await run('ship', 'spec', spec)).toBe("That item isn't unique, so nobody could fly it or load it. Set unique: True with /gm item define first.");
    expect(getShipSpec(db, 'scout')).toBeUndefined();
    await run('item', 'define', { id: 'scout', name: 'Scout', unique: true });
    expect(await run('ship', 'spec', spec)).toBe('Ship spec set: its hold takes 10,000 kg.');
    expect(await run('ship', 'spec', { ...spec, hold: 2500.5 })).toBe('Ship spec set: its hold takes 2,500.5 kg.');
    await run('ship', 'spec', spec);
    expect(getShipSpec(db, 'scout')).toMatchObject({ hold_g: 2_500_500, speed_multiplier: 2 });
    expect(option('ship', 'spec', 'hold')).toMatchObject({ min_value: 0 });
  });
});

describe('the lists', () => {
  it('show weights and holds', async () => {
    await run('item', 'define', { id: 'ore', name: 'Ore', weight: 5 });
    await run('item', 'define', { id: 'scout', name: 'Scout', kind: 'ship', unique: true });
    await run('ship', 'spec', { item: 'scout', 'fuel-mult': 1, 'speed-mult': 2 });
    expect(await run('item', 'list')).toBe('ore — Ore (common) · 5 kg\nscout — Scout (common, unique) · ship');
    expect(await run('ship', 'list')).toBe('scout — fuel ×1, speed ×2, hold 10,000 kg');
  });
});
