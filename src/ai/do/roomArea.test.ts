import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { addRoomKey, createRoom } from '../../db/repositories/rooms.js';
import { giveItem } from '../../world/inventory.js';
import { ACTOR, NOW, buildWorld, evalHooks } from '../doEval/world.js';
import { enterRoomPresence, leaveRoomPresence } from '../../world/roomPresence.js';
import { describeScene, executeDoAction } from './execute.js';
import { abilitiesHere } from './guide.js';
import { interpreterPrompt, narratorPrompt } from './prompts.js';
import { buildDoScene, sceneText } from './scene.js';
import { doTools, parseDoCall, roomActions } from './tools.js';
import type { MovementDeps } from '../../types.js';
import { addGamblingLocation } from '../../db/repositories/config.js';
import { defineItem } from '../../db/repositories/itemDefs.js';
import { createInstance } from '../../db/repositories/itemInstances.js';
import { addDiscovery } from '../../db/repositories/playerDiscoveries.js';
import { createPlayer, setPlayerLocation } from '../../db/repositories/players.js';
import { setShipSpec } from '../../db/repositories/shipSpecs.js';
import { createRoute } from '../../db/repositories/transitRoutes.js';

const h = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);

/** Kestrel owns The Den at Main Complex; Vael holds a key; Doran stays in the main area. */
function world() {
  const db = buildWorld();
  createRoom(db, { threadId: 't-den', locationId: 'main-complex', ownerId: ACTOR, name: 'The Den' });
  addRoomKey(db, 't-den', 'vael');
  return db;
}

describe('/do outside a room is as before (2026-12-20)', () => {
  it('the scene, tools, look-around and both prompts are byte-for-byte those from before rooms were places', () => {
    const db = buildWorld(); // the fingerprints were taken on this world before the change
    const s = buildDoScene(db, ACTOR, NOW)!;
    expect(s.channelId).toBe('main-complex');
    expect(s.room).toBeUndefined();
    const np = narratorPrompt('The Watcher', s, { facts: ['Kestrel waves.'], keep: ['Kestrel'] }, 'slowly');
    expect({
      sceneText: h(sceneText(s)), tools: h(JSON.stringify(doTools(s))), describe: h(describeScene(s)),
      interp: h(JSON.stringify(interpreterPrompt(sceneText(s), 'wave'))), narrSystem: h(np.system), narrUser: h(np.user),
    }).toEqual({
      // tools: the give_credits action was added on purpose (2026-12-20); nothing else changed.
      sceneText: '865bd25277def1ff', tools: '1848747b12331927', describe: '2ff9477780fc2c3b',
      interp: '08fd893f1a542de3', narrSystem: 'fc322ceb4d281f25', narrUser: '3433f74cc3ef6e28',
    });
  });

  it('someone in a room is not in the main area: not here, and not someone to give to', () => {
    const db = world();
    enterRoomPresence(db, 'vael', 't-den', NOW);
    const s = buildDoScene(db, ACTOR, NOW)!;
    expect(s.present).toEqual(['Doran']);
    expect(sceneText(s)).toContain('- People here: Doran');
  });
});

describe('/do inside a room (2026-12-20)', () => {
  function inDen() {
    const db = world();
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    enterRoomPresence(db, 'vael', 't-den', NOW);
    giveItem(db, { type: 'location', id: 'main-complex' }, 'hand-lamp', 1, 0); // lying in the main area
    return db;
  }

  it('the same place, but its own channel and its own people', () => {
    const db = inDen();
    const s = buildDoScene(db, ACTOR, NOW)!;
    expect(s.locationId).toBe('main-complex');
    expect(s.channelId).toBe('t-den');
    expect(s.room).toEqual({ threadId: 't-den', name: 'The Den' });
    expect(s.present).toEqual(['Vael']);
    expect(buildDoScene(db, 'doran', NOW)!.present).toEqual([]);
  });

  it('indoors only: nothing of the main area (ground, shop, gambling, creatures, harvests, remains, ruins, crafting, shuttles, ships); paths stay', () => {
    const db = inDen();
    const outside = buildDoScene(db, 'doran', NOW)!;
    expect(outside.ground.length + outside.forSale.length).toBeGreaterThan(0);
    const s = buildDoScene(db, ACTOR, NOW)!;
    expect([s.ground, s.forSale, s.buying, s.creatures, s.resources, s.remains, s.recipes, s.ruins]).toEqual([[], [], [], [], [], [], [], []]);
    expect([s.gambling, s.shuttle, s.charter]).toEqual([false, undefined, undefined]);
    expect(s.places.length).toBe(outside.places.length);
  });

  it('the tools: no drop (it would land in the main area), no pick-up or shop; leaving the room is offered', () => {
    const db = inDen();
    giveItem(db, { type: 'player', id: ACTOR }, 'ration-bar', 1, 0);
    const s = buildDoScene(db, ACTOR, NOW)!;
    const names = doTools(s).map((t) => t.name);
    expect(names).not.toContain('drop');
    expect(names).not.toContain('pick_up');
    expect(names).not.toContain('buy');
    expect(names).toContain('give');
    expect(names).toContain('move');
    const room = doTools(s).find((t) => t.name === 'room')!;
    expect(JSON.stringify(room.parameters)).toContain('"leave"');
    expect(room.description).toContain('leave the room they\'re in, back out into the rest of Main Complex');
    expect(sceneText(s)).toContain('- Outside this room: the rest of Main Complex. Going back out there');
    expect(parseDoCall({ name: 'drop', args: { item: 'Ration Bar' }, raw: '' }, s).kind).toBe('invalid');
    expect(parseDoCall({ name: 'room', args: { action: 'leave' }, raw: '' }, s)).toEqual({ kind: 'room', action: 'leave' });
    expect(abilitiesHere(s)).not.toContain('drop things');
    // Not offered to someone with no room to be in.
    const out = buildDoScene(db, 'doran', NOW)!;
    expect(parseDoCall({ name: 'room', args: { action: 'leave' }, raw: '' }, out).kind).toBe('invalid');
  });

  it('"leave the room" from outside (live report, 2026-12-20): offered as leave, never read as enter, and answered without going in', async () => {
    const db = inDen();
    leaveRoomPresence(db, ACTOR); // e.g. typed in the place's channel, which already took them out
    const s = buildDoScene(db, ACTOR, NOW)!;
    expect(s.room).toBeUndefined();
    expect(roomActions(s)).toContain('enter');
    expect(roomActions(s)).toContain('leave');
    const room = doTools(s).find((t) => t.name === 'room')!;
    expect(room.description).toContain("or leave a room (they're in no room now, already out in the main area of Main Complex: a request to leave, exit or step out of a room is this, never enter)");
    const out = await executeDoAction(s, parseDoCall({ name: 'room', args: { action: 'leave' }, raw: '' }, s) as never, {
      movement: { db, now: () => NOW } as unknown as MovementDeps, now: NOW, rng: () => 0.5, ask: { choice: async () => 0, yesNo: async () => true }, hooks: evalHooks(),
    });
    expect(out).toMatchObject({ ok: false, privateReply: "You aren't in a private room: you're already out in Main Complex." });
    expect(buildDoScene(db, ACTOR, NOW)!.room).toBeUndefined();
  });

  it('the room it is in is not one to enter', () => {
    const db = inDen();
    expect(buildDoScene(db, 'vael', NOW)!.rooms.enterable).toEqual([]);
    leaveRoomPresence(db, 'vael');
    expect(buildDoScene(db, 'vael', NOW)!.rooms.enterable.map((r) => r.threadId)).toEqual(['t-den']);
  });

  it('the AI is told it is a private room at the place, never the room\'s name (a guest\'s: the owner\'s own was given before); the player\'s look says which room', () => {
    const db = inDen();
    const guest = buildDoScene(db, 'vael', NOW)!;
    expect(sceneText(guest)).toContain('- Location: a private room at Main Complex (planet Retaw)');
    expect(sceneText(guest)).not.toContain('The Den');
    const s = buildDoScene(db, ACTOR, NOW)!;
    for (const scene of [s, guest]) {
      const np = narratorPrompt('The Watcher', scene, { facts: ['Kestrel waves.'], keep: ['Kestrel'] });
      expect(np.user).toContain('Setting: a private room at Main Complex, on the planet Retaw.');
      expect(np.system + np.user).not.toContain('The Den');
    }
    const look = describeScene(s);
    expect(look).toContain('**Main Complex** (Retaw), in your room "The Den"');
    expect(look).toContain('Here: Vael');
    expect(look).not.toContain('Doran');
    expect(look).not.toContain('Hand Lamp');
    expect(describeScene(guest)).toContain('in the room "The Den"');
  });

  it("/do's accusation in a room is announced in the room's thread, as /accuse typed there is (review, 2026-12-20)", async () => {
    const db = inDen();
    const s = buildDoScene(db, ACTOR, NOW)!;
    const seen: unknown[][] = [];
    const hooks = { ...evalHooks(), accused: async (...a: unknown[]) => { seen.push(a); } };
    const vael = s.people!.find((p) => p.label === 'Vael')!;
    const out = await executeDoAction(s, { kind: 'accuse', person: vael } as never, {
      movement: { db, now: () => NOW } as unknown as MovementDeps, now: NOW, rng: () => 0.5, ask: { choice: async () => 0, yesNo: async () => true }, hooks,
    });
    expect(out.ok).toBe(true);
    expect(seen).toEqual([[ACTOR, 'vael', 'main-complex', 't-den']]);
  });

  it('leaving the room: private, nothing posted; the character is back in the main area', async () => {
    const db = inDen();
    const s = buildDoScene(db, ACTOR, NOW)!;
    const movement = { db, now: () => NOW } as unknown as MovementDeps;
    const out = await executeDoAction(s, { kind: 'room', action: 'leave' }, {
      movement, now: NOW, rng: () => 0.5, ask: { choice: async () => 0, yesNo: async () => true }, hooks: evalHooks(),
    });
    expect(out.ok).toBe(true);
    expect(out.publicLine).toBeUndefined();
    expect(out.privateReply).toBe("You step out of the room, back into Main Complex. Act in <#main-complex> from here: a command or post in the room's thread takes you back in.");
    expect(buildDoScene(db, ACTOR, NOW)!.room).toBeUndefined();
  });

  it('someone no longer in the room by the time it runs is not given to, looked at or stolen from', async () => {
    const db = inDen();
    giveItem(db, { type: 'player', id: ACTOR }, 'ration-bar', 1, 0);
    const s = buildDoScene(db, ACTOR, NOW)!;
    const vael = s.people!.find((p) => p.label === 'Vael')!;
    leaveRoomPresence(db, 'vael'); // stepped out while Kestrel was asked
    const ctx = { movement: { db, now: () => NOW } as unknown as MovementDeps, now: NOW, rng: () => 0.5, ask: { choice: async () => 0, yesNo: async () => true }, hooks: evalHooks() };
    const item = s.carrying.find((i) => i.name === 'Ration Bar')!;
    for (const action of [
      { kind: 'give', person: vael, item, quantity: 1 },
      { kind: 'look_at', person: vael },
      { kind: 'steal', person: vael },
    ] as const) {
      const out = await executeDoAction(s, action as never, ctx);
      expect(out.ok, action.kind).toBe(false);
      expect(out.privateReply, action.kind).toContain("isn't here with you");
    }
  });
});

describe('/do inside a room: what the breakage checks asked for (2026-12-20)', () => {
  const ctxFor = (db: ReturnType<typeof world>, log: string[] = []) => ({
    movement: { db, now: () => NOW } as unknown as MovementDeps, now: NOW, rng: () => 0.5,
    ask: { choice: async () => 0, yesNo: async () => true }, hooks: evalHooks(log),
  });

  it('at a starport with gambling and the player\'s own ship: none of the three from inside a room', () => {
    const db = buildWorld();
    const port = (id: string) => ({ id, hub_location_id: id, dest_location_id: '', vehicle_channel_id: `${id}-veh`, flight_duration: 120_000, departure_interval: 300_000, boarding_window: 60_000, next_departure_at: NOW + 300_000, rotation: 0 });
    createRoute(db, port('landing-port-36'));
    createRoute(db, port('abrogate-tavern'));
    defineItem(db, { id: 'scout', name: 'Scout', description: '', rarity: 'rare', value: 100, kind: 'ship', is_unique: 1, max_stack: 0 });
    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 1, speed_multiplier: 1 });
    createInstance(db, 'scout', 'player', ACTOR, '[]');
    addDiscovery(db, ACTOR, 'abrogate-tavern', NOW);
    addGamblingLocation(db, 'landing-port-36');
    setPlayerLocation(db, ACTOR, 'landing-port-36');
    createRoom(db, { threadId: 't-lounge', locationId: 'landing-port-36', ownerId: ACTOR, name: 'Lounge' });
    const out = buildDoScene(db, ACTOR, NOW)!;
    expect([out.gambling, !!out.shuttle, !!out.charter]).toEqual([true, true, true]);
    enterRoomPresence(db, ACTOR, 't-lounge', NOW);
    const s = buildDoScene(db, ACTOR, NOW)!;
    expect([s.gambling, s.shuttle, s.charter]).toEqual([false, undefined, undefined]);
    expect(doTools(s).map((t) => t.name).filter((n) => ['gamble', 'book_shuttle', 'charter'].includes(n))).toEqual([]);
  });

  it('a seen act is limited per room: a look in the room, then in the main area, both show', async () => {
    const db = world();
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    const inRoom = await executeDoAction(buildDoScene(db, ACTOR, NOW)!, { kind: 'look' }, ctxFor(db));
    expect(inRoom.publicLine).toBeDefined();
    leaveRoomPresence(db, ACTOR);
    const outside = await executeDoAction(buildDoScene(db, ACTOR, NOW)!, { kind: 'look' }, ctxFor(db));
    expect(outside.publicLine).toBeDefined();
  });

  it('looking someone over is limited per room too', async () => {
    const db = world();
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    enterRoomPresence(db, 'vael', 't-den', NOW);
    const s = buildDoScene(db, ACTOR, NOW)!;
    const vael = s.people!.find((p) => p.label === 'Vael')!;
    expect((await executeDoAction(s, { kind: 'look_at', person: vael }, ctxFor(db))).publicLine).toBeDefined();
    leaveRoomPresence(db, ACTOR);
    leaveRoomPresence(db, 'vael');
    const out = buildDoScene(db, ACTOR, NOW)!;
    expect((await executeDoAction(out, { kind: 'look_at', person: out.people!.find((p) => p.label === 'Vael')! }, ctxFor(db))).publicLine).toBeDefined();
  });

  it('a trade\'s question is asked in the room\'s thread', async () => {
    const db = world();
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    enterRoomPresence(db, 'vael', 't-den', NOW);
    const s = buildDoScene(db, ACTOR, NOW)!;
    const where: string[] = [];
    const ctx = ctxFor(db);
    ctx.hooks = { ...ctx.hooks, askOther: async (_u, loc) => { where.push(loc); return 'timeout'; } };
    const ore = s.carrying.find((i) => i.name === 'Ferrite Ore')!;
    await executeDoAction(s, { kind: 'trade', person: s.people!.find((p) => p.label === 'Vael')!, offer: ore, offerQuantity: 1, want: 'Data Shard', wantItemId: 'data-shard', wantQuantity: 1 } as never, ctx);
    expect(where).toEqual(['t-den']);
  });

  it('a key goes only to someone still in the room with the owner', async () => {
    const db = world();
    createPlayer(db, { userId: 'mira', characterName: 'Mira', species: 'human', locationId: 'main-complex', now: 0 });
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    addRoomKey(db, 't-den', 'mira');
    enterRoomPresence(db, 'mira', 't-den', NOW);
    const s = buildDoScene(db, ACTOR, NOW)!;
    const mira = s.people!.find((p) => p.label === 'Mira')!;
    db.prepare("DELETE FROM room_keys WHERE user_id = 'mira'").run(); // she can't stay in; she's out
    const log: string[] = [];
    const out = await executeDoAction(s, { kind: 'room', action: 'key', person: mira }, ctxFor(db, log));
    expect(out).toMatchObject({ ok: false, privateReply: "Mira isn't here any more, so no key was given." });
    expect(log).toEqual([]);
  });
});

describe('after a wait inside the action (review, 2026-12-20)', () => {
  function den() {
    const db = world();
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    enterRoomPresence(db, 'vael', 't-den', NOW);
    return db;
  }
  const base = (db: ReturnType<typeof world>) => ({
    movement: { db, now: () => NOW } as unknown as MovementDeps, now: NOW, rng: () => 0.1,
    ask: { choice: async () => 0, yesNo: async () => true }, hooks: evalHooks(),
  });
  const holdings = (db: ReturnType<typeof world>, id: string) => JSON.stringify(db.prepare("SELECT item_id, quantity FROM inventory_stacks WHERE holder_type = 'player' AND holder_id = ? ORDER BY item_id").all(id));

  for (const who of [ACTOR, 'vael']) {
    it(`a trade accepted after ${who === ACTOR ? 'the offerer' : 'the other'} stepped out: nothing traded`, async () => {
      const db = den();
      const s = buildDoScene(db, ACTOR, NOW)!;
      const ctx = base(db);
      ctx.hooks = { ...ctx.hooks, askOther: async () => { leaveRoomPresence(db, who); return 'yes'; } };
      const before = [holdings(db, ACTOR), holdings(db, 'vael')];
      const ore = s.carrying.find((i) => i.name === 'Ferrite Ore')!;
      const out = await executeDoAction(s, { kind: 'trade', person: s.people!.find((p) => p.label === 'Vael')!, offer: ore, offerQuantity: 1, want: 'Ferrite Ore', wantItemId: 'ferrite-ore', wantQuantity: 1 } as never, ctx);
      expect(out).toMatchObject({ ok: false, privateReply: "You're no longer together — the trade didn't happen." });
      expect([holdings(db, ACTOR), holdings(db, 'vael')]).toEqual(before);
    });
  }

  it('a trade accepted after both stepped out together: nothing traded (its line would go to the room)', async () => {
    const db = den();
    const s = buildDoScene(db, ACTOR, NOW)!;
    const ctx = base(db);
    ctx.hooks = { ...ctx.hooks, askOther: async () => { leaveRoomPresence(db, ACTOR); leaveRoomPresence(db, 'vael'); return 'yes'; } };
    const ore = s.carrying.find((i) => i.name === 'Ferrite Ore')!;
    const out = await executeDoAction(s, { kind: 'trade', person: s.people!.find((p) => p.label === 'Vael')!, offer: ore, offerQuantity: 1, want: 'Ferrite Ore', wantItemId: 'ferrite-ore', wantQuantity: 1 } as never, ctx);
    expect(out).toMatchObject({ ok: false, privateReply: "You're no longer together — the trade didn't happen." });
  });

  it('a steal whose victim stepped out while the thief chose: nothing taken', async () => {
    const db = world();
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    addRoomKey(db, 't-den', 'doran');
    enterRoomPresence(db, 'doran', 't-den', NOW);
    const s = buildDoScene(db, ACTOR, NOW)!;
    const ctx = base(db);
    ctx.ask = { choice: async () => { leaveRoomPresence(db, 'doran'); return 0; }, yesNo: async () => true };
    const before = holdings(db, 'doran');
    const out = await executeDoAction(s, { kind: 'steal', person: s.people!.find((p) => p.label === 'Doran')! }, ctx);
    expect(out).toMatchObject({ ok: false, privateReply: 'They have stepped away: you come up empty.' });
    expect(holdings(db, 'doran')).toBe(before);
  });
});
