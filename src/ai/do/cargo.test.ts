/** Loading and unloading one's own ship through `/do` (2026-12-21), as /cargo does. */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { setCarryLimitKg } from '../../db/repositories/config.js';
import { getStack } from '../../db/repositories/inventoryStacks.js';
import { defineItem } from '../../db/repositories/itemDefs.js';
import { createInstance } from '../../db/repositories/itemInstances.js';
import { listAudit } from '../../db/repositories/aiAudit.js';
import { setImprisoned, setPlayerLocation } from '../../db/repositories/players.js';
import { createRoom } from '../../db/repositories/rooms.js';
import { setShipSpec } from '../../db/repositories/shipSpecs.js';
import { createRoute } from '../../db/repositories/transitRoutes.js';
import type { Db, MovementDeps } from '../../types.js';
import { weightOf } from '../../world/carry.js';
import { giveItem, holdOf } from '../../world/inventory.js';
import { cargoText } from '../../world/playerInfo.js';
import { enterRoomPresence } from '../../world/roomPresence.js';
import { ACTOR, NOW, buildWorld, evalHooks } from '../doEval/world.js';
import type { Completer, SafetyClassifier } from '../llmClient.js';
import { executeDoAction, type RunnableAction } from './execute.js';
import { abilitiesHere } from './guide.js';
import { profileForPrompt } from '../profile.js';
import { runDo } from './run.js';
import { buildDoScene, sceneText } from './scene.js';
import { doTools, parseDoCall } from './tools.js';

const PACK = { type: 'player', id: ACTOR } as const;
const PORT = 'landing-port-36';

/** Kestrel at a starport with `ships` Scouts and 4 Ferrite Ore (1 kg each). */
function setup(ships = 1, at = PORT, ports = [PORT, 'abrogate-tavern']) {
  const db = buildWorld();
  for (const id of ports) {
    createRoute(db, { id, hub_location_id: id, dest_location_id: '', vehicle_channel_id: `${id}-veh`, flight_duration: 120_000, departure_interval: 300_000, boarding_window: 60_000, next_departure_at: NOW + 300_000, rotation: 0 });
  }
  defineItem(db, { id: 'scout', name: 'Scout', description: '', rarity: 'rare', value: 100, kind: 'ship', is_unique: 1 });
  setShipSpec(db, { item_id: 'scout', fuel_multiplier: 1, speed_multiplier: 1 });
  const ids = Array.from({ length: ships }, () => createInstance(db, 'scout', 'player', ACTOR, '[]'));
  setPlayerLocation(db, ACTOR, at);
  const scene = () => buildDoScene(db, ACTOR, NOW)!;
  const tools = () => doTools(scene());
  const params = (name: string) => tools().find((t) => t.name === name)?.parameters as { properties: Record<string, { enum?: string[] }>; required: string[] } | undefined;
  const parse = (name: string, args: Record<string, unknown>) => parseDoCall({ name, args, raw: '' }, scene());
  const movement: MovementDeps = { db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} };
  const run = async (name: string, args: Record<string, unknown>) => {
    const action = parse(name, args);
    expect(action.kind).not.toBe('invalid');
    return executeDoAction(scene(), action as RunnableAction, { movement, now: NOW, rng: () => 0.5, ask: { choice: async () => 0, yesNo: async () => true }, hooks: evalHooks() });
  };
  return { db, ids, scene, tools, params, parse, run };
}
const inPack = (db: Db, item: string) => getStack(db, 'player', ACTOR, item)?.quantity ?? 0;
const inHold = (db: Db, ship: number, item: string) => getStack(db, 'ship', String(ship), item)?.quantity ?? 0;
const names = (tools: { name: string }[]) => tools.map((t) => t.name).filter((n) => /ship$/.test(n));

const SAFE: SafetyClassifier = { name: 's', complete: (async () => 'SAFE') as Completer };
async function flow(w: ReturnType<typeof setup>, call: { name: string; args: Record<string, unknown> }, pick: number | null, typed = 'load it up') {
  const asked: string[] = [];
  const executed: RunnableAction[] = [];
  const interpreter = (async () => null) as Completer;
  interpreter.withTools = async () => ({ text: null, calls: [{ ...call, raw: '' }], moderated: false });
  const r = await runDo({
    db: w.db, scene: w.scene(), now: NOW, text: typed, voice: 'The Curious',
    interpreter, narrator: (async () => null) as Completer, classifiers: [SAFE],
    ask: { choice: async (q, labels) => { asked.push(`${q} ${labels.join(' | ')}`); return pick; }, yesNo: async (q) => { asked.push(q); return true; } },
    execute: async (a) => { executed.push(a); return { ok: true, privateReply: 'done' }; },
    vehicleFare: () => null,
  });
  return { r, asked, executed, action: (JSON.parse(listAudit(w.db)[0].verdict!) as { action: unknown }).action };
}

describe('/do load and unload: when they are offered (2026-12-21)', () => {
  it('loading, with something to load; unloading, with something in a hold; a ship is never cargo', () => {
    const { db, ids, tools, params, scene } = setup();
    expect(names(tools())).toEqual(['load_ship']);
    expect(params('load_ship')).toMatchObject({ required: ['item'], properties: { item: { enum: ['everything', 'Ferrite Ore'] } } });
    expect(params('load_ship')!.properties.ship).toBeUndefined(); // one ship: nothing to choose
    expect(sceneText(scene())).toContain("- In the hold of the player's own ship Scout, docked here: nothing");
    giveItem(db, holdOf(ids[0]), 'data-shard', 3, NOW);
    expect(names(tools())).toEqual(['load_ship', 'unload_ship']);
    expect(params('unload_ship')).toMatchObject({ required: ['item'], properties: { item: { enum: ['everything', 'Data Shard'] } } });
    expect(sceneText(scene())).toContain("- In the hold of the player's own ship Scout, docked here: Data Shard ×3");
    expect(params('clarify')!.properties.action.enum).toEqual(expect.arrayContaining(['load_ship', 'unload_ship']));
    expect(abilitiesHere(scene())).toMatch(/load your ship.*unload your ship/);
    db.prepare("DELETE FROM inventory_stacks WHERE holder_type = 'player'").run();
    expect(names(tools())).toEqual(['unload_ship']);
  });

  it('a ship is never cargo, even one of a type that is not unique (review)', () => {
    const { db, params } = setup();
    defineItem(db, { id: 'skiff', name: 'Skiff', description: '', rarity: 'common', value: 1, kind: 'ship', is_unique: 0 });
    giveItem(db, PACK, 'skiff', 2, NOW);
    expect(params('load_ship')!.properties.item.enum).toEqual(['everything', 'Ferrite Ore']);
  });

  it('works where there is only one starport, though there is nowhere to fly', () => {
    const { tools } = setup(1, PORT, [PORT]);
    expect(names(tools())).toEqual(['load_ship']);
    expect(tools().map((t) => t.name)).not.toContain('charter');
  });

  it('not without a ship, away from a starport, imprisoned, or in a private room; nor is the hold told', () => {
    const none = setup(0);
    const away = setup(1, 'main-complex');
    const jailed = setup();
    setImprisoned(jailed.db, ACTOR, true);
    const room = setup();
    createRoom(room.db, { threadId: 't-den', locationId: PORT, ownerId: ACTOR, name: 'The Den' });
    enterRoomPresence(room.db, ACTOR, 't-den', NOW);
    for (const w of [none, away, jailed, room]) {
      for (const id of w.ids) giveItem(w.db, holdOf(id), 'data-shard', 3, NOW);
      expect(names(w.tools())).toEqual(w === none ? [] : ['load_or_unload_ship']);
      expect(sceneText(w.scene())).not.toContain('In the hold');
      expect(w.parse('load_ship', { item: 'everything' })).toEqual({ kind: 'invalid', reason: 'no ship here' });
    }
  });
});

describe("a ship owner who can't reach the hold (paid check, 2026-12-21: the AI walked them to the starport)", () => {
  it('may still ask: the AI has an action for it, which is no clarify choice and nothing they can do here', () => {
    const away = setup(1, 'main-complex');
    const tool = away.tools().find((t) => t.name === 'load_or_unload_ship')!;
    expect(tool.parameters).toMatchObject({ properties: {}, required: [] });
    expect(tool.description).toMatch(/never call move/);
    expect(away.params('clarify')!.properties.action.enum).not.toContain('load_or_unload_ship');
    expect(abilitiesHere(away.scene())).not.toMatch(/load your ship/);
    // Where it can be reached, the real ones are there instead.
    expect(names(setup().tools())).toEqual(['load_ship']);
    expect(setup().parse('load_or_unload_ship', {})).toMatchObject({ kind: 'invalid' });
    expect(setup(0, 'main-complex').parse('load_or_unload_ship', {})).toMatchObject({ kind: 'invalid' });
  });

  it.each([
    ['away from a starport', () => setup(1, 'main-complex'), "You must be at a starport to reach a ship's hold."],
    ['imprisoned', () => { const w = setup(); setImprisoned(w.db, ACTOR, true); return w; }, "You can't reach a ship's hold while imprisoned."],
    ['in a private room', () => {
      const w = setup();
      createRoom(w.db, { threadId: 't-den', locationId: PORT, ownerId: ACTOR, name: 'The Den' });
      enterRoomPresence(w.db, ACTOR, 't-den', NOW);
      return w;
    }, "You're in a private room. Step out of it to reach your ship's hold."],
  ])('%s: told why, privately; nothing is asked or done', async (_where, world, why) => {
    const w = world();
    const { r, asked, executed } = await flow(w, { name: 'load_or_unload_ship', args: {} }, 0, 'load my ore onto the ship');
    expect(r).toEqual({ stage: 'refused', privateReply: why, publicPost: null });
    expect([asked, executed]).toEqual([[], []]);
  });
});

describe('what the AI reads elsewhere is unchanged, byte for byte', () => {
  const h = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
  // Taken before /do could load a ship.
  it.each([
    ['at a starport, no ship', PORT, 0, '4006c211943a559e', '4276eefc096ed94c'],
    ['at a starport, a ship', PORT, 1, '079a4fefe344cc69', '5542873721a6072b'],
    ['elsewhere, no ship', 'main-complex', 0, '865bd25277def1ff', '1848747b12331927'],
    ['elsewhere, a ship', 'main-complex', 1, 'ee468b248496575a', '423a69d789118159'],
  ])('%s', (_name, at, ships, text, tools) => {
    const s = setup(ships, at).scene();
    // With the ship's own additions taken out, the rest is as it was.
    const { cargo, ownsShip, ...before } = s;
    expect([h(sceneText(before)), h(JSON.stringify(doTools(before)))]).toEqual([text, tools]);
    expect([!!cargo, !!ownsShip]).toEqual([ships === 1 && at === PORT, ships === 1]);
    if (!cargo) expect(sceneText(s)).toBe(sceneText(before));
    if (!ownsShip) expect(doTools(s)).toEqual(doTools(before));
  });
});

describe('/do load and unload: what is read from the call', () => {
  it('everything, one item, a number of it (never more than there are); no number is all of it', () => {
    const { db, ids, parse } = setup();
    giveItem(db, holdOf(ids[0]), 'data-shard', 3, NOW);
    const ship = { instanceId: ids[0], label: 'Scout' };
    expect(parse('load_ship', { item: 'everything' })).toMatchObject({ kind: 'cargo', dir: 'load', item: null, quantity: null, ship });
    expect(parse('load_ship', { item: 'ferrite ore' })).toMatchObject({ kind: 'cargo', dir: 'load', item: { display: 'Ferrite Ore' }, quantity: null, ship });
    expect(parse('load_ship', { item: 'Ferrite Ore', quantity: 3, manner: 'grunting' })).toMatchObject({ quantity: 3, manner: 'grunting' });
    expect(parse('load_ship', { item: 'Ferrite Ore', quantity: 'all' })).toMatchObject({ quantity: null });
    // A number that makes no sense is never taken to mean all of it (review).
    for (const quantity of [0, -2, 2.5, '0', 'half']) expect(parse('load_ship', { item: 'Ferrite Ore', quantity })).toMatchObject({ kind: 'cargo', item: { display: 'Ferrite Ore' }, quantity: 'ask' });
    expect(parse('unload_ship', { item: 'Data Shard', quantity: 2 })).toMatchObject({ kind: 'cargo', dir: 'unload', item: { display: 'Data Shard' }, quantity: 2, ship });
    // Nothing named is never taken to mean everything, and each side has its own things.
    expect(parse('load_ship', {})).toEqual({ kind: 'invalid', reason: 'unknown item' });
    expect(parse('load_ship', { item: 'Data Shard' })).toEqual({ kind: 'invalid', reason: 'unknown item' });
    expect(parse('load_ship', { item: 'Scout' })).toEqual({ kind: 'invalid', reason: 'unknown item' });
  });

  it('with two ships: a named one, the only one that has it, or none yet', () => {
    const { db, ids, params, parse } = setup(2);
    expect(params('load_ship')!.properties.ship.enum).toEqual(['Scout', 'Scout #2']);
    expect(parse('load_ship', { item: 'everything' })).toMatchObject({ ship: null });
    expect(parse('load_ship', { item: 'everything', ship: 'Scout #2' })).toMatchObject({ ship: { instanceId: ids[1] } });
    expect(parse('load_ship', { item: 'everything', ship: 'Galleon' })).toEqual({ kind: 'invalid', reason: 'unknown ship' });
    giveItem(db, holdOf(ids[1]), 'data-shard', 3, NOW);
    expect(parse('unload_ship', { item: 'everything' })).toMatchObject({ ship: { instanceId: ids[1] } });
    giveItem(db, holdOf(ids[0]), 'ferrite-ore', 2, NOW);
    expect(parse('unload_ship', { item: 'everything' })).toMatchObject({ ship: null });
    expect(parse('unload_ship', { item: 'Data Shard' })).toMatchObject({ ship: { instanceId: ids[1] } });
  });

  it('two unique things of one name in different ships stay apart', () => {
    const { db, ids, params, parse } = setup(2);
    defineItem(db, { id: 'relic', name: 'Relic', description: '', rarity: 'rare', value: 1, kind: 'gear', is_unique: 1 });
    const relics = ids.map((id) => createInstance(db, 'relic', 'ship', String(id), '[]'));
    expect(params('unload_ship')!.properties.item.enum).toEqual(['everything', 'Relic (unique)', 'Relic (unique) #2']);
    expect(parse('unload_ship', { item: 'Relic (unique) #2' })).toMatchObject({ item: { ref: { instanceId: relics[1] } }, ship: { instanceId: ids[1] } });
  });
});

describe('/do load and unload: what happens, and who reads what', () => {
  it('one item: others read how many of what; no weight', async () => {
    const { db, ids, run } = setup();
    expect(await run('load_ship', { item: 'Ferrite Ore', quantity: 3 })).toEqual({
      ok: true,
      narration: { facts: ['Kestrel loads 3× Ferrite Ore onto their own ship, a Scout.'], keep: ['Kestrel', 'Ferrite Ore'] },
      fallbackLine: '*Kestrel loads 3× Ferrite Ore onto their Scout.*',
      summary: '📦 Kestrel loads 3× Ferrite Ore · onto their Scout',
      privateReply: 'Loaded onto your Scout: 3× Ferrite Ore.',
    });
    expect([inPack(db, 'ferrite-ore'), inHold(db, ids[0], 'ferrite-ore')]).toEqual([1, 3]);
    expect(await run('unload_ship', { item: 'Ferrite Ore' })).toEqual({
      ok: true,
      narration: { facts: ['Kestrel unloads 3× Ferrite Ore from their own ship, a Scout.'], keep: ['Kestrel', 'Ferrite Ore'] },
      fallbackLine: '*Kestrel unloads 3× Ferrite Ore from their Scout.*',
      summary: '📦 Kestrel unloads 3× Ferrite Ore · from their Scout',
      privateReply: 'Unloaded from your Scout: 3× Ferrite Ore.',
    });
    expect(inPack(db, 'ferrite-ore')).toBe(4);
  });

  it('everything: the list is only for the player', async () => {
    const { db, ids, run } = setup();
    giveItem(db, PACK, 'data-shard', 2, NOW);
    const loaded = await run('load_ship', { item: 'everything' });
    expect(loaded).toEqual({
      ok: true,
      narration: { facts: ['Kestrel loads their whole pack onto their own ship, a Scout.', 'What was moved is not said.'], keep: ['Kestrel'] },
      fallbackLine: '*Kestrel loads their whole pack onto their Scout.*',
      summary: '📦 Kestrel loads their whole pack · onto their Scout',
      privateReply: expect.stringMatching(/^Loaded onto your Scout: .*4× Ferrite Ore/),
    });
    expect(loaded.privateReply).toContain('2× Data Shard');
    expect([inPack(db, 'ferrite-ore'), inHold(db, ids[0], 'ferrite-ore'), inHold(db, ids[0], 'data-shard')]).toEqual([0, 4, 2]);
    const back = await run('unload_ship', { item: 'everything' });
    expect(back.summary).toBe('📦 Kestrel unloads all the cargo · from their Scout');
    expect(back.narration!.facts).toEqual(['Kestrel unloads all the cargo from their own ship, a Scout.', 'What was moved is not said.']);
    expect(inPack(db, 'data-shard')).toBe(2);
  });

  it("what doesn't fit stays, said to the player; others read only what moved, and never that it was all", async () => {
    const { db, ids, run } = setup();
    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 1, speed_multiplier: 1, hold_g: 3_000 });
    const one = await run('load_ship', { item: 'Ferrite Ore' });
    expect(one.summary).toBe('📦 Kestrel loads 3× Ferrite Ore · onto their Scout');
    expect(one.privateReply).toBe('Loaded onto your Scout: 3× Ferrite Ore. No room in the hold for the rest: Ferrite Ore.');
    expect(await run('load_ship', { item: 'everything' })).toEqual({ ok: false, privateReply: 'Cannot load: There is no room in the hold.' });

    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 1, speed_multiplier: 1, hold_g: 5_000 });
    giveItem(db, PACK, 'data-shard', 9, NOW);
    const part = await run('load_ship', { item: 'everything' });
    expect(part.fallbackLine).toBe('*Kestrel loads part of their pack onto their Scout.*');
    expect(part.narration!.facts).toEqual(['Kestrel loads part of their pack onto their own ship, a Scout.', 'What was moved is not said.']);
    expect(part.summary).toBe('📦 Kestrel loads part of their pack · onto their Scout');

    setCarryLimitKg(db, { base: weightOf(db, PACK) / 1000 + 2, perEnergy: 0 });
    const some = await run('unload_ship', { item: 'everything' });
    expect(some.summary).toBe('📦 Kestrel unloads part of the cargo · from their Scout');
    expect(some.privateReply).toContain('Too heavy to carry, so still in the hold: ');
    expect(weightOf(db, holdOf(ids[0]))).toBe(3_000);
  });

  it('a number over what is there now moves what there is; what is gone is refused', async () => {
    const { db, ids, parse, run, scene } = setup();
    expect((await run('load_ship', { item: 'Ferrite Ore', quantity: 50 })).privateReply).toBe('Loaded onto your Scout: 4× Ferrite Ore.');
    const action = parse('unload_ship', { item: 'Ferrite Ore' }) as RunnableAction;
    const s = scene();
    db.prepare("DELETE FROM inventory_stacks WHERE holder_type = 'ship' AND holder_id = ?").run(String(ids[0]));
    const deps: MovementDeps = { db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} };
    expect(await executeDoAction(s, action, { movement: deps, now: NOW, rng: () => 0.5, ask: { choice: async () => 0, yesNo: async () => true }, hooks: evalHooks() }))
      .toEqual({ ok: false, privateReply: "Cannot unload: That isn't in the hold." });
  });

  it('a number that makes no sense is asked for, up to what fits; no answer moves nothing (review)', async () => {
    const { db, ids, parse, scene } = setup();
    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 1, speed_multiplier: 1, hold_g: 3_000 });
    const asked: string[] = [];
    const go = (pick: (labels: string[]) => number | null) => executeDoAction(scene(), parse('load_ship', { item: 'Ferrite Ore', quantity: 0 }) as RunnableAction, {
      movement: { db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} },
      now: NOW, rng: () => 0.5, ask: { choice: async (q, labels) => { asked.push(`${q} ${labels.join(' | ')}`); return pick(labels); }, yesNo: async () => true }, hooks: evalHooks(),
    });
    expect(await go(() => null)).toEqual({ ok: false, privateReply: 'You leave it where it is (no answer).' });
    expect(inHold(db, ids[0], 'ferrite-ore')).toBe(0);
    expect((await go((labels) => labels.length - 1)).privateReply).toBe('Loaded onto your Scout: 3× Ferrite Ore. No room in the hold for the rest: Ferrite Ore.');
    expect(asked).toEqual(Array(2).fill('How many Ferrite Ore? One | Half (2) | As many as fit (3)'));
  });

  it('names with markdown in them are shown as typed', async () => {
    const { db, run } = setup();
    defineItem(db, { id: 'scout', name: 'S*c*out', description: '', rarity: 'rare', value: 100, kind: 'ship', is_unique: 1 });
    const out = await run('load_ship', { item: 'everything' });
    expect(out.fallbackLine).toBe('*Kestrel loads their whole pack onto their S\\*c\\*out.*');
    expect(out.summary).toBe('📦 Kestrel loads their whole pack · onto their S\\*c\\*out');
  });
});

describe('/do load and unload through the whole flow', () => {
  it('one ship: nothing is asked; the AI log keeps names, no ids', async () => {
    const out = await flow(setup(), { name: 'load_ship', args: { item: 'Ferrite Ore', quantity: 2 } }, 0);
    expect(out.asked).toEqual([]);
    expect(out.executed).toMatchObject([{ kind: 'cargo', quantity: 2, ship: { label: 'Scout' } }]);
    expect(out.action).toEqual({ kind: 'cargo', dir: 'load', item: 'Ferrite Ore', quantity: 2, ship: 'Scout' });
  });

  it('several and none named: asked which, only those that could be meant; no answer moves nothing', async () => {
    const w = setup(3);
    const load = await flow(w, { name: 'load_ship', args: { item: 'everything' } }, 1);
    expect(load.asked).toEqual(['Which ship? Scout | Scout #2 | Scout #3']);
    expect(load.executed).toMatchObject([{ kind: 'cargo', item: null, ship: { instanceId: w.ids[1] } }]);
    for (const id of [w.ids[0], w.ids[2]]) giveItem(w.db, holdOf(id), 'data-shard', 1, NOW);
    const unload = await flow(w, { name: 'unload_ship', args: { item: 'Data Shard' } }, 1);
    expect(unload.asked).toEqual(['Which ship? Scout | Scout #3']);
    expect(unload.executed).toMatchObject([{ ship: { instanceId: w.ids[2] } }]);
    const silent = await flow(w, { name: 'load_ship', args: { item: 'everything' } }, null);
    expect([silent.r.stage, silent.executed]).toEqual(['timed-out', []]);
  });

  it('which item is asked with how many there are', async () => {
    const w = setup();
    giveItem(w.db, PACK, 'data-shard', 2, NOW);
    const out = await flow(w, { name: 'clarify', args: { action: 'load_ship', options: ['Ferrite Ore', 'Data Shard', 'everything'] } }, 2);
    expect(out.asked).toEqual(['Load which? Ferrite Ore (×4) | Data Shard (×2) | Everything']);
    expect(out.executed).toMatchObject([{ kind: 'cargo', dir: 'load', item: null }]);
  });

  it('a number they said is kept when which item has to be asked (review)', async () => {
    const w = setup();
    giveItem(w.db, PACK, 'data-shard', 40, NOW);
    expect(w.params('clarify')!.properties.quantity).toMatchObject({ type: 'integer' });
    expect(setup(0).params('clarify')!.properties.quantity).toBeUndefined();
    const out = await flow(w, { name: 'clarify', args: { action: 'load_ship', options: ['Ferrite Ore', 'Data Shard'], quantity: 10 } }, 1);
    expect(out.executed).toMatchObject([{ kind: 'cargo', item: { display: 'Data Shard' }, quantity: 10 }]);
  });

  it("a thing in the hold is never read as the person it's named after (review)", async () => {
    const w = setup();
    setPlayerLocation(w.db, 'doran', PORT);
    defineItem(w.db, { id: 'idol', name: 'Doran Idol', description: '', rarity: 'rare', value: 1, kind: 'gear', is_unique: 0 });
    giveItem(w.db, holdOf(w.ids[0]), 'idol', 1, NOW);
    // The narrator is told about the characters the player names: Doran's profile goes only when Doran is named.
    const told = async (typed: string) => {
      const seen: string[] = [];
      const interpreter = (async () => null) as Completer;
      interpreter.withTools = async () => ({ text: null, calls: [{ name: 'unload_ship', args: { item: 'Doran Idol' }, raw: '' }], moderated: false });
      const narrator = (async () => null) as Completer;
      narrator.detailed = async (system, user) => { seen.push(`${system}\n${user}`); return { text: null, moderated: false }; };
      await runDo({
        db: w.db, scene: w.scene(), now: NOW, text: typed, voice: 'The Curious', interpreter, narrator, classifiers: [SAFE],
        ask: { choice: async () => 0, yesNo: async () => true },
        execute: async () => ({ ok: true, privateReply: 'done', narration: { facts: ['Kestrel takes the Doran Idol out of the hold.'], keep: ['Kestrel', 'Doran Idol'] }, fallbackLine: '*Kestrel takes the Doran Idol out of the hold.*' }),
        vehicleFare: () => null,
      });
      return seen.join('\n');
    };
    const doran = profileForPrompt(w.db, 'doran')!;
    expect(doran).toBeTruthy();
    const unnamed = await told('move the Doran Idol out of the hold');
    expect(unnamed).toContain('Doran Idol'); // the narrator was asked
    expect(unnamed).not.toContain(doran);
    expect(await told('move the Doran Idol out of the hold for Doran')).toContain(doran);
  });
});

describe("/do checks a ship's hold (2026-12-21)", () => {
  it('for someone with a ship, from anywhere; the answer is private and others see a manifest checked', async () => {
    const { db, ids, params, tools, run } = setup(1, 'main-complex');
    giveItem(db, holdOf(ids[0]), 'data-shard', 3, NOW);
    expect(params('check')!.properties.what.enum).toEqual(['inventory', 'credits', 'map', 'weather', 'wanted', 'cargo']);
    expect(tools().find((t) => t.name === 'check')!.description).toContain("what is in their ship's hold");
    const out = await run('check', { what: 'cargo' });
    expect(out).toEqual({ ok: true, privateReply: cargoText(db, ACTOR), publicLine: '*Kestrel looks over a cargo manifest.*', quiet: true });
    expect(out.privateReply).toContain('Data Shard ×3');
  });

  it('not offered, or taken, without one', () => {
    const { params, parse } = setup(0);
    expect(params('check')!.properties.what.enum).not.toContain('cargo');
    expect(parse('check', { what: 'cargo' })).toEqual({ kind: 'invalid', reason: 'unknown check' });
  });
});
