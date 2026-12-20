/** Private rooms through `/do` (2026-12-18), as /room. */
import { describe, expect, it } from 'vitest';
import { addRoomKey, createRoom } from '../../db/repositories/rooms.js';
import { listAudit } from '../../db/repositories/aiAudit.js';
import { setPlayerLocation } from '../../db/repositories/players.js';
import type { MovementDeps } from '../../types.js';
import { ACTOR, NOW, buildWorld, evalHooks } from '../doEval/world.js';
import type { Completer, SafetyClassifier } from '../llmClient.js';
import { executeDoAction, type DoAsk, type RunnableAction } from './execute.js';
import { TEMPLATES } from './prompts.js';
import { confirmRisky } from './risky.js';
import { ownWords, ROOM_NAMED_LINE, runDo } from './run.js';
import { buildDoScene, sceneText } from './scene.js';
import { doTools, parseDoCall, roomActions } from './tools.js';

const call = (args: Record<string, unknown>) => ({ name: 'room', args, raw: '' });
type Params = { properties: Record<string, { enum?: string[] }>; required: string[] };
const roomTool = (db: ReturnType<typeof buildWorld>) => doTools(buildDoScene(db, ACTOR, NOW)!).find((t) => t.name === 'room')?.parameters as Params | undefined;

/** Kestrel's room "The Den" at Main Complex, Vael holding a key; and Doran's "Back Office", to which Kestrel holds one. */
function withRooms() {
  const db = buildWorld();
  createRoom(db, { threadId: 't-den', locationId: 'main-complex', ownerId: ACTOR, name: 'The Den' });
  addRoomKey(db, 't-den', 'vael');
  createRoom(db, { threadId: 't-office', locationId: 'main-complex', ownerId: 'doran', name: 'Back Office' });
  addRoomKey(db, 't-office', ACTOR);
  return db;
}

describe('the scene and the tool', () => {
  it('without a room: create; with one: key (someone here), revoke (a key holder), disband; enter where they may', () => {
    const plain = buildWorld();
    expect(roomActions(buildDoScene(plain, ACTOR, NOW)!)).toEqual(['create']);
    expect(roomTool(plain)).toMatchObject({ required: ['action'], properties: { action: { enum: ['create'] }, name: {} } });
    expect(roomTool(plain)!.properties.person).toBeUndefined();
    expect(sceneText(buildDoScene(plain, ACTOR, NOW)!)).not.toMatch(/room/i);

    const db = withRooms();
    const s = buildDoScene(db, ACTOR, NOW)!;
    expect(s.rooms.owned).toMatchObject({ threadId: 't-den', name: 'The Den', keyHolders: [{ name: 'Vael', userId: 'vael' }] });
    expect(s.rooms.enterable.map((r) => r.name).sort()).toEqual(['Back Office', 'The Den']);
    // 'leave' too, so "leave the room" from outside isn't read as enter (live report, 2026-12-20).
    expect(roomActions(s)).toEqual(['enter', 'key', 'revoke', 'disband', 'leave']);
    const tool = roomTool(db)!;
    expect(tool.properties.name).toBeUndefined(); // they own one here: nothing to create
    expect(tool.properties.person.enum!.sort()).toEqual(['Doran', 'Vael']);
    expect(sceneText(s)).toContain("- The player's own room here: The Den (keys held by: Vael)");
    // Another player's room name is their unscreened words: never given to the AI (review, 2026-12-18).
    expect(tool.properties.room).toBeUndefined();
    expect(sceneText(s)).toContain('- The player holds a key to a private room here that someone else owns (its name is not given; the game asks which)');
    expect(JSON.stringify(doTools(s)) + sceneText(s)).not.toContain('Back Office');
  });

  it('a key holder elsewhere can still have their key taken back; key needs someone here', () => {
    const db = withRooms();
    setPlayerLocation(db, 'vael', 'refinery');
    setPlayerLocation(db, 'doran', 'refinery');
    const s = buildDoScene(db, ACTOR, NOW)!;
    expect(roomActions(s)).toEqual(['enter', 'revoke', 'disband', 'leave']);
    expect(parseDoCall(call({ action: 'revoke', person: 'Vael' }), s)).toMatchObject({ kind: 'room', action: 'revoke', person: { userId: 'vael' } });
    expect(parseDoCall(call({ action: 'key', person: 'Vael' }), s)).toEqual({ kind: 'invalid', reason: 'unknown room action' });
  });

  it('parse: each action with what it needs; anything not possible here is invalid', () => {
    const plain = buildDoScene(buildWorld(), ACTOR, NOW)!;
    expect(parseDoCall(call({ action: 'create', name: ' The Den ' }), plain)).toEqual({ kind: 'room', action: 'create', name: 'The Den' });
    expect(parseDoCall(call({ action: 'create' }), plain)).toEqual({ kind: 'invalid', reason: 'no room name' });
    expect(parseDoCall(call({ action: 'disband' }), plain)).toEqual({ kind: 'invalid', reason: 'unknown room action' });
    expect(parseDoCall(call({ action: 'enter' }), plain)).toEqual({ kind: 'invalid', reason: 'unknown room action' });
    const s = buildDoScene(withRooms(), ACTOR, NOW)!;
    expect(parseDoCall(call({ action: 'create', name: 'Another' }), s)).toEqual({ kind: 'invalid', reason: 'unknown room action' });
    // Which room is never the model's to say: runDo matches the player's words, else they pick.
    expect(parseDoCall(call({ action: 'enter' }), s)).toEqual({ kind: 'room', action: 'enter', room: null }); // two: the player picks
    expect(parseDoCall(call({ action: 'enter', room: 'Back Office' }), s)).toEqual({ kind: 'room', action: 'enter', room: null });
    expect(parseDoCall(call({ action: 'key', person: 'Doran' }), s)).toMatchObject({ kind: 'room', action: 'key', person: { userId: 'doran' } });
    expect(parseDoCall(call({ action: 'revoke', person: 'Doran' }), s)).toEqual({ kind: 'invalid', reason: 'unknown person' }); // holds no key
    expect(parseDoCall(call({ action: 'disband' }), s)).toEqual({ kind: 'room', action: 'disband' });
    expect(parseDoCall(call({ action: 'demolish' }), s)).toEqual({ kind: 'invalid', reason: 'unknown room action' });
  });

  it('enter with only one room to enter needs no pick', () => {
    const db = buildWorld();
    createRoom(db, { threadId: 't-office', locationId: 'main-complex', ownerId: 'doran', name: 'Back Office' });
    addRoomKey(db, 't-office', ACTOR);
    expect(parseDoCall(call({ action: 'enter' }), buildDoScene(db, ACTOR, NOW)!)).toEqual({ kind: 'room', action: 'enter', room: { threadId: 't-office', name: 'Back Office' } });
  });
});

describe('ownWords', () => {
  it("finds the model's name in what the player typed, case and quotes aside, and keeps the player's spelling", () => {
    expect(ownWords('make a room called "The Den" please', 'the den')).toBe('The Den');
    expect(ownWords('make a room called The Den', '"The Den"')).toBe('The Den');
    expect(ownWords('make a cosy room', 'The Cosy Room')).toBeNull(); // the model's words, not theirs
    expect(ownWords('make a room', '  ')).toBeNull();
    expect(ownWords(`call it ${'x'.repeat(101)}`, 'x'.repeat(101))).toBeNull(); // too long for a thread
    // Whole words only, cut from what they typed (review, 2026-12-18).
    expect(ownWords('make a room in the garden', 'den')).toBeNull();
    expect(ownWords('a room called İstanbul Den', 'istanbul den')).toBeNull(); // a dotted I is not an i
    expect(ownWords('İİ a room called The Den', 'the den')).toBe('The Den');
    expect(ownWords('call it Den (2)', 'Den (2)')).toBe('Den (2)');
  });
});

describe('confirmations', () => {
  it('creating (with its name), disbanding and giving a key are asked; the others are not', () => {
    const db = withRooms();
    const s = buildDoScene(db, ACTOR, NOW)!;
    const q = (args: Record<string, unknown>) => confirmRisky(db, s, parseDoCall(call(args), s) as RunnableAction);
    expect(q({ action: 'disband' })).toBe('Disband your room "The Den"? Its private thread, and everything said in it, is deleted.');
    expect(q({ action: 'key', person: 'Doran' })).toBe('Give Doran (<@doran>) a key to your room "The Den"? They can then enter it.');
    expect(q({ action: 'revoke', person: 'Vael' })).toBeNull();
    const plain = buildWorld();
    const none = buildDoScene(plain, ACTOR, NOW)!;
    expect(confirmRisky(plain, none, parseDoCall(call({ action: 'create', name: 'The Den' }), none) as RunnableAction))
      .toBe('Create a private room here called "The Den"? Only you, and those you give a key to, can enter it.');
    expect(q({ action: 'enter', room: 'Back Office' })).toBeNull();
  });
});

describe('the executor', () => {
  const movement = (db: ReturnType<typeof buildWorld>): MovementDeps => ({ db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} });
  const run = async (db: ReturnType<typeof buildWorld>, args: Record<string, unknown>, ask: DoAsk = { choice: async () => 0, yesNo: async () => true }) => {
    const log: string[] = [];
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const out = await executeDoAction(scene, parseDoCall(call(args), scene) as RunnableAction, { movement: movement(db), now: NOW, rng: () => 0.5, ask, hooks: evalHooks(log) });
    return { out, log };
  };

  it("runs /room's own functions and says what they say, privately", async () => {
    expect(await run(buildWorld(), { action: 'create', name: 'The Den' })).toEqual({ out: { ok: true, privateReply: 'Created your room "The Den".' }, log: ['kestrel created room "The Den"'] });
    const db = withRooms();
    expect((await run(db, { action: 'disband' })).log).toEqual(['kestrel disbanded their room']);
    expect((await run(db, { action: 'key', person: 'Doran' })).log).toEqual(['kestrel grant key doran']);
    expect((await run(db, { action: 'revoke', person: 'Vael' })).log).toEqual(['kestrel revoke key vael']);
    const only = buildWorld();
    createRoom(only, { threadId: 't-office', locationId: 'main-complex', ownerId: 'doran', name: 'Back Office' });
    addRoomKey(only, 't-office', ACTOR);
    expect(await run(only, { action: 'enter' })).toEqual({ out: { ok: true, privateReply: 'Entered t-office.' }, log: ['kestrel entered t-office'] });
  });

  it("what /room says no to is logged as not done (review)", async () => {
    const db = withRooms();
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const hooks = { ...evalHooks(), room: { ...evalHooks().room, disband: async () => ({ ok: false, reply: "You don't own a room here." }) } };
    const out = await executeDoAction(scene, parseDoCall(call({ action: 'disband' }), scene) as RunnableAction, { movement: movement(db), now: NOW, rng: () => 0.5, ask: { choice: async () => 0, yesNo: async () => true }, hooks });
    expect(out).toEqual({ ok: false, privateReply: "You don't own a room here." });
  });

  it('a key goes only to someone still here: one who left while the owner was asked gets none (review)', async () => {
    const db = withRooms();
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const action = parseDoCall(call({ action: 'key', person: 'Doran' }), scene) as RunnableAction;
    setPlayerLocation(db, 'doran', 'refinery');
    const log: string[] = [];
    const out = await executeDoAction(scene, action, { movement: movement(db), now: NOW, rng: () => 0.5, ask: { choice: async () => 0, yesNo: async () => true }, hooks: evalHooks(log) });
    expect(out).toEqual({ ok: false, privateReply: "Doran isn't here any more, so no key was given." });
    expect(log).toEqual([]);
  });

  it('enter with two rooms and none named: the player picks privately; no answer enters nothing', async () => {
    const db = withRooms();
    const asked: string[] = [];
    const picked = await run(db, { action: 'enter' }, { choice: async (q, labels) => { asked.push(`${q} ${labels.join(' | ')}`); return labels.indexOf('Back Office'); }, yesNo: async () => true });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/^Which room do you want to enter\? /);
    expect(picked.log).toEqual(['kestrel entered t-office']);
    const none = await run(db, { action: 'enter' }, { choice: async () => null, yesNo: async () => true });
    expect(none).toEqual({ out: { ok: false, privateReply: 'Room entry cancelled (no answer).' }, log: [] });
  });
});

describe('through runDo', () => {
  const SAFE: SafetyClassifier = { name: 's', complete: (async () => 'SAFE') as Completer };
  async function go(db: ReturnType<typeof buildWorld>, text: string, args: Record<string, unknown>, answer: boolean | null = true) {
    const asked: string[] = [];
    const executed: RunnableAction[] = [];
    const interpreter = (async () => null) as Completer;
    const prompts: string[] = [];
    interpreter.withTools = async (system, user) => { prompts.push(`${system}\n${user}`); return { text: null, calls: [call(args)], moderated: false }; };
    const r = await runDo({
      db, scene: buildDoScene(db, ACTOR, NOW)!, now: NOW, text, voice: 'The Curious',
      interpreter, narrator: (async () => null) as Completer, classifiers: [SAFE],
      ask: { choice: async () => 0, yesNo: async (q) => { asked.push(q); return answer; } },
      execute: async (a) => { executed.push(a); return { ok: true, privateReply: 'done' }; },
      vehicleFare: () => null,
    });
    return { r, asked, executed, prompts, action: JSON.parse(listAudit(db)[0].verdict!).action as unknown };
  }

  it("create keeps the player's own words for the name, not the model's, and asks with that name", async () => {
    const t = await go(buildWorld(), 'Make a private room called the Smugglers\' Nook', { action: 'create', name: "The Smugglers' Nook" });
    expect(t.executed).toEqual([{ kind: 'room', action: 'create', name: "the Smugglers' Nook" }]);
    expect(t.asked).toEqual(['Create a private room here called "the Smugglers\' Nook"? Only you, and those you give a key to, can enter it.']);
    const no = await go(buildWorld(), 'open up a private room for us', { action: 'create', name: 'for us' }, false);
    expect(no.executed).toEqual([]);
    expect(no.r.stage).toBe('declined');
    expect(t.action).toEqual({ kind: 'room', action: 'create', name: "The Smugglers' Nook" });
  });

  it("a name the player didn't type, or none, creates nothing: they're asked to name it themselves", async () => {
    const t = await go(buildWorld(), 'make me a cosy private room', { action: 'create', name: 'Cosy Hideaway' });
    expect(t.executed).toEqual([]);
    expect(t.r).toMatchObject({ stage: 'no-action', privateReply: TEMPLATES.roomName, publicPost: null });
    const none = await go(buildWorld(), 'open up a private room for us', { action: 'create' });
    expect(none.executed).toEqual([]);
    expect(none.r).toMatchObject({ stage: 'no-action', privateReply: TEMPLATES.roomName, publicPost: null });
  });

  it("enter: the room the player named, by code, never by the model; otherwise the private list (review)", async () => {
    const named = await go(withRooms(), 'go into the back office', { action: 'enter' });
    expect(named.executed).toEqual([{ kind: 'room', action: 'enter', room: { threadId: 't-office', name: 'Back Office' } }]);
    expect(named.asked).toEqual([]);
    const unnamed = await go(withRooms(), 'go into a private room', { action: 'enter', room: 'The Den' });
    expect(unnamed.executed).toEqual([{ kind: 'room', action: 'enter', room: null }]);
  });

  it("the AI is told the player's words name a room they may enter, never which (paid check, 2026-12-18)", async () => {
    const named = await go(withRooms(), 'go into the back office', { action: 'enter' });
    expect(named.prompts[0]).toContain(ROOM_NAMED_LINE);
    // The name is only in what the player typed, never in what the game says.
    expect(named.prompts[0].split('go into the back office').join('')).not.toMatch(/back office/i);
    const unnamed = await go(withRooms(), 'go into a private room', { action: 'enter' });
    expect(unnamed.prompts[0]).not.toContain(ROOM_NAMED_LINE);
    const elsewhere = await go(buildWorld(), 'go into the back office', { action: 'look' });
    expect(elsewhere.prompts[0]).not.toContain(ROOM_NAMED_LINE); // no key: nothing to say
  });

  it('disband runs only on 👍', async () => {
    const yes = await go(withRooms(), 'disband my room', { action: 'disband' });
    expect(yes.executed).toEqual([{ kind: 'room', action: 'disband' }]);
    expect(yes.asked).toHaveLength(1);
    const no = await go(withRooms(), 'disband my room', { action: 'disband' }, false);
    expect(no.executed).toEqual([]);
    expect(no.r.stage).toBe('declined');
    const key = await go(withRooms(), 'give Doran a key to my room', { action: 'key', person: 'Doran' }, null);
    expect(key.executed).toEqual([]);
    expect(key.r.stage).toBe('timed-out');
    expect(key.action).toEqual({ kind: 'room', action: 'key', person: 'Doran' });
  });
});
