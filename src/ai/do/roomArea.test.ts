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
import { doTools, parseDoCall } from './tools.js';
import type { MovementDeps } from '../../types.js';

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
      sceneText: '865bd25277def1ff', tools: '94dda94c148fcd2a', describe: '2ff9477780fc2c3b',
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
    expect(room.description).toContain('step out');
    expect(parseDoCall({ name: 'drop', args: { item: 'Ration Bar' }, raw: '' }, s).kind).toBe('invalid');
    expect(parseDoCall({ name: 'room', args: { action: 'leave' }, raw: '' }, s)).toEqual({ kind: 'room', action: 'leave' });
    expect(abilitiesHere(s)).not.toContain('drop things');
    // Not offered outside a room.
    const out = buildDoScene(db, 'doran', NOW)!;
    expect(parseDoCall({ name: 'room', args: { action: 'leave' }, raw: '' }, out).kind).toBe('invalid');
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

  it('leaving the room: private, nothing posted; the character is back in the main area', async () => {
    const db = inDen();
    const s = buildDoScene(db, ACTOR, NOW)!;
    const movement = { db, now: () => NOW } as unknown as MovementDeps;
    const out = await executeDoAction(s, { kind: 'room', action: 'leave' }, {
      movement, now: NOW, rng: () => 0.5, ask: { choice: async () => 0, yesNo: async () => true }, hooks: evalHooks(),
    });
    expect(out.ok).toBe(true);
    expect(out.publicLine).toBeUndefined();
    expect(out.privateReply).toContain('Main Complex');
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
