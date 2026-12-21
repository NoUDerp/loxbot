import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setCarryLimitKg } from '../db/repositories/config.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { createInstance, getInstance } from '../db/repositories/itemInstances.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { setShipSpec } from '../db/repositories/shipSpecs.js';
import { createRoute } from '../db/repositories/transitRoutes.js';
import { applySchema } from '../db/schema.js';
import { giveItem } from '../world/inventory.js';

// /cargo (2026-12-21): 5 kg ore, a 100 kg pack, a 200 kg hold.
let db: Database.Database;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
interface Asked { question: string; labels: string[]; descriptions: (string | undefined)[]; private: boolean }
let asked: Asked[];
let answers: (string | (() => string) | null)[];
vi.mock('../discord/reactionPrompt.js', () => ({
  askChoice: async (_i: unknown, question: string, choices: { label: string; description?: string; value: unknown }[], options: { private?: boolean } = {}) => {
    asked.push({ question, labels: choices.map((c) => c.label), descriptions: choices.map((c) => c.description), private: !!options.private });
    const next = answers.shift();
    const label = typeof next === 'function' ? next() : next;
    return choices.find((c) => c.label === label)?.value ?? null;
  },
}));
const { default: cargo } = await import('./cargo.js');
const { default: interactionCreate } = await import('../events/interactionCreate.js');

let ship: number;
const me = { type: 'player' as const, id: 'u1' };
const hold = (id = ship) => ({ type: 'ship' as const, id: String(id) });
const ore = (h: { type: string; id: string }) => getStack(db, h.type, h.id, 'ore')?.quantity ?? 0;

beforeEach(() => {
  asked = [];
  db = new Database(':memory:');
  applySchema(db);
  for (const id of ['port', 'field']) upsertLocation(db, { id, planet: 'P', place: id, name: id, now: 0 });
  createRoute(db, { id: 'port', hub_location_id: 'port', dest_location_id: '', vehicle_channel_id: 'veh', flight_duration: 60_000, departure_interval: 600_000, boarding_window: 60_000, next_departure_at: 0 });
  setCarryLimitKg(db, { base: 100, perEnergy: 0 });
  const item = (id: string, name: string, weight_g: number, kind = 'material', is_unique: 0 | 1 = 0) => defineItem(db, { id, name, description: '', rarity: 'common', value: 1, kind, is_unique, weight_g });
  item('ore', 'Ore', 5_000);
  item('fuel', 'Fuel', 1_000);
  item('saw', 'Saw', 2_000, 'gear', 1);
  item('scout', 'Scout', 0, 'ship', 1);
  setShipSpec(db, { item_id: 'scout', fuel_multiplier: 1, speed_multiplier: 1, hold_g: 200_000 });
  createPlayer(db, { userId: 'u1', characterName: 'Kes', species: 's', locationId: 'port', now: 0 });
  ship = createInstance(db, 'scout', 'player', 'u1', '[]');
});

async function run(sub: string, options: { item?: string; amount?: number } = {}, ...replies: typeof answers) {
  answers = replies;
  const said: string[] = [];
  await cargo.execute({
    guildId: 'g1', channelId: 'port', user: { id: 'u1' },
    options: { getSubcommand: () => sub, getInteger: () => options.amount ?? null, getString: () => options.item ?? null },
    editReply: async (o: { content: string }) => { said.push(o.content); },
  } as never);
  return said.at(-1);
}

describe('/cargo load', () => {
  it('asks what, Everything first, then how many, all of it privately', async () => {
    giveItem(db, me, 'ore', 40, 0);
    createInstance(db, 'saw', 'player', 'u1', '[]');
    expect(await run('load', {}, 'Ore (×40)', 'Half (20)')).toBe('Loaded onto your Scout: 20× Ore.');
    expect(asked).toEqual([
      { question: 'Load what?', labels: ['Everything', 'Ore (×40)', 'Saw (unique)'], descriptions: ['As much as fits', '200 kg', '2 kg'], private: true },
      { question: 'How many Ore?', labels: ['One', 'Half (20)', 'All (40)'], descriptions: [undefined, undefined, undefined], private: true },
    ]);
    expect([ore(me), ore(hold())]).toEqual([20, 20]);
  });
  it('Everything moves what fits and says what did not', async () => {
    giveItem(db, me, 'ore', 50, 0);
    expect(await run('load', {}, 'Everything')).toBe('Loaded onto your Scout: 40× Ore. No room in the hold for the rest: 10× Ore.');
  });
  it('item: and amount: skip the questions; a name typed by hand works too', async () => {
    giveItem(db, me, 'ore', 40, 0);
    const saw = createInstance(db, 'saw', 'player', 'u1', '[]');
    expect(await run('load', { item: 'stack:ore', amount: 3 })).toBe('Loaded onto your Scout: 3× Ore.');
    expect(await run('load', { item: 'oRE ', amount: 2 })).toBe('Loaded onto your Scout: 2× Ore.');
    expect(await run('load', { item: `instance:${saw}` })).toBe('Loaded onto your Scout: Saw.');
    expect(await run('load', { item: 'Plank' })).toBe("You don't have that with you.");
    expect(await run('load', { item: 'stack:ore', amount: 36 })).toBe('Cannot load: You only have 35.');
    expect(asked).toEqual([]);
    expect(ore(hold())).toBe(5);
  });
  it("amount: with no item asks only what there can be so many of", async () => {
    giveItem(db, me, 'ore', 40, 0);
    expect(await run('load', { amount: 4 }, 'Ore (×40)')).toBe('Loaded onto your Scout: 4× Ore.');
    expect(asked.map((a) => a.labels)).toEqual([['Ore (×40)']]);
  });
  it('the most that fits is said for the hold, not for them', async () => {
    giveItem(db, me, 'ore', 50, 0);
    expect(await run('load', { item: 'stack:ore' }, 'As many as fit (40)')).toBe('Loaded onto your Scout: 40× Ore. No room in the hold for the rest: 10× Ore.');
    expect(asked[0].labels).toEqual(['One', 'Half (25)', 'As many as fit (40)']);
    expect(ore(hold())).toBe(40);
  });
  it('a suggestion picked is that very item, though another is spelt the same but for its case (review)', async () => {
    defineItem(db, { id: 'ORE', name: 'Old Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
    giveItem(db, me, 'ORE', 3, 0);
    giveItem(db, me, 'ore', 3, 0);
    expect(await run('load', { item: 'stack:ore', amount: 3 })).toBe('Loaded onto your Scout: 3× Ore.');
    expect(await run('load', { item: 'stack:ORE', amount: 3 })).toBe('Loaded onto your Scout: 3× Old Ore.');
  });
  it('a ship is no cargo: named, it says so; of a type that is not unique, it is not offered (review)', async () => {
    expect(await run('load', { item: 'scout' })).toBe("A ship can't be loaded into a ship.");
    defineItem(db, { id: 'skiff', name: 'Skiff', description: '', rarity: 'common', value: 1, kind: 'ship', is_unique: 0 });
    giveItem(db, me, 'skiff', 2, 0);
    expect(await run('load')).toBe('You have nothing to load.');
    expect(await run('load', { item: 'Skiff' })).toBe("A ship can't be loaded into a ship.");
    expect(await run('load', { item: 'Saw' })).toBe("You don't have that with you.");
  });
  it('with two ships asks which', async () => {
    const second = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, me, 'ore', 1, 0);
    giveItem(db, hold(second), 'ore', 2, 0);
    let n = 0;
    // Both are called Scout: told apart by what is in them.
    expect(await run('load', { item: 'stack:ore' }, () => { n = asked[0].descriptions.length; return 'Scout #2'; })).toBe('Loaded onto your Scout #2: Ore.');
    expect(asked[0]).toEqual({ question: 'Which ship?', labels: ['Scout', 'Scout #2'], descriptions: ['0 of 200 kg', '10 of 200 kg'], private: true });
    expect([n, ore(hold(second))]).toEqual([2, 3]);
  });
  it('is checked again after the questions: they have walked off, or the ship has gone', async () => {
    giveItem(db, me, 'ore', 4, 0);
    expect(await run('load', {}, () => { setPlayerLocation(db, 'u1', 'field'); return 'Everything'; })).toBe("Cannot load: You must be at a starport to reach a ship's hold.");
    setPlayerLocation(db, 'u1', 'port');
    expect(await run('load', {}, () => { db.prepare("UPDATE item_instances SET holder_id = 'u2'").run(); return 'Everything'; })).toBe("Cannot load: You don't have that ship with you.");
    expect(ore(me)).toBe(4);
  });
  it('says why not before asking anything', async () => {
    expect(await run('load')).toBe('You have nothing to load.');
    setPlayerLocation(db, 'u1', 'field');
    expect(await run('load')).toBe("You must be at a starport to reach a ship's hold.");
    db.prepare('DELETE FROM item_instances').run();
    expect(await run('load')).toBe('You do not own a ship.');
    db.prepare('DELETE FROM players').run();
    expect(await run('load')).toBe('You need to /register a character first.');
    expect(asked).toEqual([]);
  });
  it('no answer moves nothing', async () => {
    giveItem(db, me, 'ore', 4, 0);
    expect(await run('load', {}, null)).toBe('Loading cancelled (timed out).');
    expect(await run('load', {}, 'Ore (×4)', null)).toBe('Loading cancelled (timed out).');
    expect(ore(me)).toBe(4);
  });
});

describe('/cargo unload', () => {
  it('asks what is in the hold, and how many they can carry', async () => {
    giveItem(db, hold(), 'ore', 40, 0);
    expect(await run('unload', {}, 'Ore (×40)', 'As many as you can carry (20)')).toBe('Unloaded from your Scout: 20× Ore. Too heavy to carry, so still in the hold: 20× Ore.');
    expect(asked[0]).toMatchObject({ question: 'Unload what?', labels: ['Everything', 'Ore (×40)'], descriptions: ['As much as you can carry', '200 kg'] });
    expect([ore(me), ore(hold())]).toEqual([20, 20]);
  });
  it('of two ships, takes the only one that has it; asks when both do', async () => {
    const second = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, hold(second), 'ore', 2, 0);
    expect(await run('unload', { item: 'Ore', amount: 1 })).toBe('Unloaded from your Scout #2: Ore.');
    expect(asked).toEqual([]);
    giveItem(db, hold(), 'fuel', 2, 0);
    await run('unload', { amount: 1 }, 'Scout', 'Fuel (×2)');
    expect(asked.map((a) => a.question)).toEqual(['Which ship?', 'Unload what?']);
    expect(getStack(db, 'player', 'u1', 'fuel')?.quantity).toBe(1);
  });
  it('an empty hold, or something that is not in it', async () => {
    expect(await run('unload')).toBe('Nothing is in the hold.');
    giveItem(db, hold(), 'ore', 2, 0);
    expect(await run('unload', { item: 'Fuel' })).toBe("That isn't in the hold.");
  });
});

describe('/cargo view', () => {
  it('works from anywhere, and only then may it be typed where the character is not', async () => {
    setPlayerLocation(db, 'u1', 'field');
    expect(await run('view')).toBe('🚀 **Scout**: 0 of 200 kg\n• Nothing in the hold');
    const typedAway = async (sub: string) => {
      const reply = vi.fn(async () => {});
      const execute = vi.fn(async () => {});
      await interactionCreate.execute({
        commandName: 'cargo', guildId: 'g1', channelId: 'port', channel: { isThread: () => false }, user: { id: 'u1' }, replied: false, deferred: false,
        isAutocomplete: () => false, isChatInputCommand: () => true, isMessageContextMenuCommand: () => false, isButton: () => false,
        options: { getSubcommand: () => sub }, client: { commands: new Map([['cargo', { ...cargo, execute }]]) }, reply, deferReply: async () => {}, editReply: async () => {},
      } as never);
      return [execute.mock.calls.length, reply.mock.calls.length];
    };
    expect(await typedAway('view')).toEqual([1, 0]);
    expect(await typedAway('load')).toEqual([0, 1]);
  });
});

describe('autocomplete for item:', () => {
  async function offered(sub: string, typed = '') {
    const respond = vi.fn<(choices: { name: string; value: string }[]) => Promise<void>>(async () => {});
    await interactionCreate.execute({
      commandName: 'cargo', guildId: 'g1', user: { id: 'u1' }, isAutocomplete: () => true,
      options: { getSubcommand: () => sub, getFocused: () => typed }, respond,
    } as never);
    return respond.mock.calls[0][0];
  }
  it('offers the pack for load (never a ship), the holds for unload', async () => {
    const second = createInstance(db, 'scout', 'player', 'u1', '[]');
    giveItem(db, me, 'ore', 4, 0);
    const saw = createInstance(db, 'saw', 'player', 'u1', '[]');
    for (const s of [ship, second]) giveItem(db, hold(s), 'fuel', 5, 0);
    expect(await offered('load')).toEqual([{ name: 'Ore (×4)', value: 'stack:ore' }, { name: 'Saw (unique)', value: `instance:${saw}` }]);
    // Not added up: an amount is taken from one ship (review).
    expect(await offered('unload')).toEqual([{ name: 'Fuel (in 2 ships)', value: 'stack:fuel' }]);
    expect(await offered('load', 'sA')).toEqual([{ name: 'Saw (unique)', value: `instance:${saw}` }]);
    expect(getInstance(db, saw)?.holder_type).toBe('player');
  });
  it('leaves out an item Discord could not send back: an id over 100 characters', async () => {
    const long = 'x'.repeat(100);
    defineItem(db, { id: long, name: 'Longwinded', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
    giveItem(db, me, long, 1, 0);
    giveItem(db, me, 'ore', 1, 0);
    expect(await offered('load')).toEqual([{ name: 'Ore (×1)', value: 'stack:ore' }]);
  });
});
