import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setCarryLimitKg } from '../db/repositories/config.js';
import { createCorpse } from '../db/repositories/corpses.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { createInstance } from '../db/repositories/itemInstances.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { addBalance, createPlayer } from '../db/repositories/players.js';
import { upsertShopItem } from '../db/repositories/shopItems.js';
import { applySchema } from '../db/schema.js';
import type { Command } from '../types.js';
import { giveItem, takeItem } from '../world/inventory.js';

// /drop, /pickup and /loot take an amount, or ask for one (2026-12-21): 5 kg ore, a 100 kg limit.
let db: Database.Database;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
interface Asked { question: string; labels: string[]; descriptions: (string | undefined)[]; private: boolean }
let asked: Asked[];
let answers: (string | (() => string | null) | null)[];
vi.mock('../discord/reactionPrompt.js', () => ({
  askChoice: async (_i: unknown, question: string, choices: { label: string; description?: string; value: unknown }[], options: { private?: boolean } = {}) => {
    asked.push({ question, labels: choices.map((c) => c.label), descriptions: choices.map((c) => c.description), private: !!options.private });
    const next = answers.shift();
    const label = typeof next === 'function' ? next() : next;
    return choices.find((c) => c.label === label)?.value ?? null;
  },
}));

const { default: drop } = await import('./drop.js');
const { default: pickup } = await import('./pickup.js');
const { default: loot } = await import('./loot.js');
const { default: buy } = await import('./buy.js');

beforeEach(() => {
  asked = [];
  answers = [];
  db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'P', place: 'dock', name: 'Dock', now: 0 });
  setCarryLimitKg(db, { base: 100, perEnergy: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, weight_g: 5_000 });
  defineItem(db, { id: 'anvil', name: 'Anvil', description: '', rarity: 'rare', value: 1, kind: 'gear', is_unique: 1, weight_g: 60_000 });
  createPlayer(db, { userId: 'u1', characterName: 'Kes', species: 's', locationId: 'dock', now: 0 });
});

const have = (type: 'player' | 'location' | 'corpse', id: string) => getStack(db, type, id, 'ore')?.quantity ?? 0;
async function run(command: Command, amount: number | null, ...replies: typeof answers) {
  answers = replies;
  const said: string[] = [];
  await command.execute({
    guildId: 'g1', channelId: 'dock', user: { id: 'u1' },
    options: { getInteger: (k: string) => (k === 'amount' ? amount : null) },
    editReply: async (o: { content: string }) => { said.push(o.content); },
  } as never);
  return said.at(-1);
}
const amountQuestion = () => asked.find((a) => a.question.startsWith('How many'));

describe('/drop', () => {
  it('asks how many, privately, and drops that many', async () => {
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 40, 0);
    expect(await run(drop, null, 'Ore (×40)', 'Half (20)')).toBe('Dropped 20× Ore.');
    expect(amountQuestion()).toEqual({ question: 'How many Ore?', labels: ['One', 'Half (20)', 'All (40)'], descriptions: [undefined, undefined, undefined], private: true });
    expect([have('player', 'u1'), have('location', 'dock')]).toEqual([20, 20]);
  });
  it('amount: skips the question; more than there are is refused', async () => {
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 40, 0);
    expect(await run(drop, 15, 'Ore (×40)')).toBe('Dropped 15× Ore.');
    expect(await run(drop, 26, 'Ore (×25)')).toBe('Cannot drop: You only have 25.');
    expect(asked).toHaveLength(2);
    expect(have('location', 'dock')).toBe(15);
  });
  it('asks nothing of a single one, or of a unique item', async () => {
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 1, 0);
    createInstance(db, 'anvil', 'player', 'u1', '[]');
    expect(await run(drop, null, 'Ore (×1)')).toBe('Dropped Ore.');
    expect(await run(drop, null, 'Anvil (unique)')).toBe('Dropped Anvil.');
    expect(amountQuestion()).toBeUndefined();
  });
  it('no answer drops nothing', async () => {
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 40, 0);
    expect(await run(drop, null, 'Ore (×40)', null)).toBe('Drop cancelled (timed out).');
    expect(have('player', 'u1')).toBe(40);
  });
});

describe('/pickup', () => {
  it('shows what each weighs, and asks how many privately: it gives away what they can carry', async () => {
    giveItem(db, { type: 'location', id: 'dock' }, 'ore', 40, 0);
    createInstance(db, 'anvil', 'location', 'dock', '[]');
    expect(await run(pickup, null, 'Ore (×40)', 'As many as you can carry (20)')).toBe("Picked up 20× Ore. You can't carry the other 20.");
    expect(asked[0]).toMatchObject({ question: 'Pick up what?', descriptions: ['5 kg each', '60 kg'], private: false });
    expect(amountQuestion()).toMatchObject({ labels: ['One', 'As many as you can carry (20)'], private: true });
  });
  it('amount: for all there are takes as many as fit, and says what stays', async () => {
    giveItem(db, { type: 'location', id: 'dock' }, 'ore', 40, 0);
    expect(await run(pickup, 40, 'Ore (×40)')).toBe("Picked up 20× Ore. You can't carry the other 20.");
    expect(await run(pickup, 7, 'Ore (×20)')).toBe("Cannot pick up: That's 35 kg, and you have room for 0 kg.");
  });
  it('with room for just one, takes it without asking and says why no more (review)', async () => {
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 19, 0);
    giveItem(db, { type: 'location', id: 'dock' }, 'ore', 40, 0);
    expect(await run(pickup, null, 'Ore (×40)')).toBe("Picked up Ore. You can't carry the other 39.");
  });
  it('says nothing of the rest while there is room for more of it', async () => {
    giveItem(db, { type: 'location', id: 'dock' }, 'ore', 40, 0);
    expect(await run(pickup, 19, 'Ore (×40)')).toBe('Picked up 19× Ore.');
    expect(await run(pickup, 1, 'Ore (×21)')).toBe("Picked up Ore. You can't carry the other 20.");
  });
  it('with room for none, says so without asking', async () => {
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 20, 0);
    giveItem(db, { type: 'location', id: 'dock' }, 'ore', 40, 0);
    expect(await run(pickup, null, 'Ore (×40)')).toBe("Cannot pick up: That's 5 kg, and you have room for 0 kg.");
    expect(amountQuestion()).toBeUndefined();
  });
  it('some went while it was asking: refused, not a smaller amount', async () => {
    giveItem(db, { type: 'location', id: 'dock' }, 'ore', 10, 0);
    const reply = await run(pickup, null, 'Ore (×10)', () => { takeItem(db, { type: 'location', id: 'dock' }, 'ore', 4); return 'All (10)'; });
    expect(reply).toBe('Cannot pick up: There are only 6.');
    expect(have('player', 'u1')).toBe(0);
  });
});

describe('/loot', () => {
  const remains = () => {
    createPlayer(db, { userId: 'u2', characterName: 'Vael', species: 's', locationId: 'dock', now: 0 });
    const id = createCorpse(db, { location_id: 'dock', owner_id: 'u2', died_at: 0 });
    giveItem(db, { type: 'corpse', id: String(id) }, 'ore', 40, 0);
    return id;
  };
  it('asks how many privately, after which remains and what', async () => {
    const id = remains();
    expect(await run(loot, null, 'Remains of Vael', 'Ore (×40)', 'One')).toBe('You take Ore from the remains.');
    expect(amountQuestion()).toMatchObject({ labels: ['One', 'As many as you can carry (20)'], private: true });
    expect(have('corpse', String(id))).toBe(39);
  });
  it('amount: for all there are takes as many as fit, and says what stays', async () => {
    remains();
    expect(await run(loot, 40, 'Remains of Vael', 'Ore (×40)')).toBe("You take 20× Ore from the remains. You can't carry the other 20.");
  });
});

describe('/buy', () => {
  it('shows what each weighs, and refuses what they cannot carry', async () => {
    upsertShopItem(db, { location_id: 'dock', item_id: 'ore', buy_price: 2, sell_price: 0, stock: 9, max_stock: 9, restock_rate: 0, last_update_at: 0 } as never);
    addBalance(db, 'u1', 10);
    giveItem(db, { type: 'player', id: 'u1' }, 'ore', 20, 0);
    expect(await run(buy, null, 'Ore — 2cr')).toBe("Cannot buy: That's 5 kg, and you have room for 0 kg.");
    expect(asked[0].descriptions).toEqual(['In stock: 9 · 5 kg each']);
  });
});
