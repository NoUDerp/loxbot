/**
 * Giving credits through /do (2026-12-20, the user: "I can't seem to give
 * things with /do or /me"; credits couldn't be given at all). Offered whenever
 * someone is here and the character has credits, whatever they carry; an
 * amount is never guessed; asked 👍 first with the exact amount; the
 * recipient is pinged in the channel without the amount; never narrated.
 */
import { describe, expect, it } from 'vitest';
import { addBalance, getBalance, setPlayerLocation } from '../../db/repositories/players.js';
import { addRoomKey, createRoom } from '../../db/repositories/rooms.js';
import type { MovementDeps } from '../../types.js';
import { getFamiliarity, noteActivity } from '../../world/familiarity.js';
import { enterRoomPresence } from '../../world/roomPresence.js';
import { ACTOR, NOW, buildWorld, evalHooks } from '../doEval/world.js';
import type { Completer } from '../llmClient.js';
import type { SafetyClassifier } from '../safety/classifier.js';
import { executeDoAction, type DoOutcome, type RunnableAction } from './execute.js';
import { abilitiesHere, ABILITY_WORDS } from './guide.js';
import { TEMPLATES } from './prompts.js';
import { confirmRisky, RISKY } from './risky.js';
import { runDo } from './run.js';
import { buildDoScene } from './scene.js';
import { doTools, parseDoCall } from './tools.js';

const call = (args: Record<string, unknown>) => ({ name: 'give_credits', args, raw: JSON.stringify(args) });
const offered = (db: ReturnType<typeof buildWorld>) => doTools(buildDoScene(db, ACTOR, NOW)!).some((t) => t.name === 'give_credits');

describe('give_credits: offered, read and asked', () => {
  it('is offered when someone is here and the character has credits, even carrying nothing', () => {
    const db = buildWorld();
    expect(offered(db)).toBe(true);
    db.prepare("DELETE FROM inventory_stacks WHERE holder_type = 'player' AND holder_id = ?").run(ACTOR);
    db.prepare("DELETE FROM item_instances WHERE holder_type = 'player' AND holder_id = ?").run(ACTOR);
    expect(offered(db)).toBe(true);
    addBalance(db, ACTOR, -getBalance(db, ACTOR));
    expect(offered(db)).toBe(false);
  });

  it('is not offered with nobody here', () => {
    const db = buildWorld();
    for (const id of ['vael', 'doran']) setPlayerLocation(db, id, 'refinery');
    expect(offered(db)).toBe(false);
  });

  it('reads the person and a whole amount; no amount, or a bad one, is null (never guessed)', () => {
    const scene = buildDoScene(buildWorld(), ACTOR, NOW)!;
    expect(parseDoCall(call({ person: 'Vael', amount: 30 }), scene)).toMatchObject({ kind: 'give_credits', person: { userId: 'vael' }, amount: 30 });
    expect(parseDoCall(call({ person: 'Vael', amount: '30' }), scene)).toMatchObject({ amount: 30 });
    for (const amount of [undefined, 0, -3, 2.5, 'lots']) expect(parseDoCall(call({ person: 'Vael', amount }), scene)).toMatchObject({ kind: 'give_credits', amount: null });
    expect(parseDoCall(call({ person: 'Nobody', amount: 5 }), scene)).toMatchObject({ kind: 'invalid' });
  });

  it('is risky: asked with the exact amount, whom, and what they have', () => {
    expect(RISKY).toContain('give_credits');
    const db = buildWorld();
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const run = parseDoCall(call({ person: 'Vael', amount: 30 }), scene) as RunnableAction;
    expect(confirmRisky(db, scene, run)).toBe('Give 30 credits to Vael (<@vael>)? You have 120. They are theirs to keep.');
  });

  it('the guide names it where it is offered', () => {
    expect(ABILITY_WORDS.give_credits).toBe('give credits');
    expect(abilitiesHere(buildDoScene(buildWorld(), ACTOR, NOW)!)).toContain('give credits');
  });
});

describe('give_credits: run', () => {
  function setup() {
    const db = buildWorld();
    const log: string[] = [];
    const hooks = evalHooks(log);
    const movement: MovementDeps = { db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} };
    const run = (args: Record<string, unknown>, between?: () => void) => {
      const scene = buildDoScene(db, ACTOR, NOW)!;
      const action = parseDoCall(call(args), scene) as RunnableAction;
      between?.();
      return executeDoAction(scene, action, { movement, now: NOW, rng: () => 0.5, hooks, ask: { choice: async () => null, yesNo: async () => true } });
    };
    return { db, log, run };
  }

  it('moves the credits, pings the recipient where it happened, and narrates nothing', async () => {
    const { db, log, run } = setup();
    const out = await run({ person: 'Vael', amount: 30 });
    expect(out).toEqual({ ok: true, privateReply: 'You give 30 credits to Vael.' });
    expect([getBalance(db, ACTOR), getBalance(db, 'vael')]).toEqual([90, 30]);
    expect(log).toEqual([`${ACTOR} gave vael credits in main-complex`]);
  });

  it('counts as doing something together, as an item gift does', async () => {
    const { db, run } = setup();
    noteActivity(db, 'vael', { channelId: 'main-complex', locationId: 'main-complex' }, NOW - 1000); // Vael around lately
    const before = getFamiliarity(db, 'vael', ACTOR);
    await run({ person: 'Vael', amount: 1 });
    expect(getFamiliarity(db, 'vael', ACTOR)).toBeGreaterThan(before);
  });

  it("in a room, the ping goes to the room's thread", async () => {
    const { db, log, run } = setup();
    createRoom(db, { threadId: 't-den', locationId: 'main-complex', ownerId: ACTOR, name: 'The Den' });
    addRoomKey(db, 't-den', 'vael');
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    enterRoomPresence(db, 'vael', 't-den', NOW);
    expect(await run({ person: 'Vael', amount: 5 })).toMatchObject({ ok: true });
    expect(log).toEqual([`${ACTOR} gave vael credits in t-den`]);
  });

  it('more than they have: refused with the game\'s reason, nothing moves, nobody pinged', async () => {
    const { db, log, run } = setup();
    expect(await run({ person: 'Vael', amount: 500 })).toEqual({ ok: false, privateReply: 'Cannot give: You only have 120 credits.' });
    expect([getBalance(db, ACTOR), getBalance(db, 'vael')]).toEqual([120, 0]);
    expect(log).toEqual([]);
  });

  it('they left while the question waited: nothing moves', async () => {
    const { db, log, run } = setup();
    const out = await run({ person: 'Vael', amount: 30 }, () => setPlayerLocation(db, 'vael', 'refinery'));
    expect(out).toEqual({ ok: false, privateReply: "Cannot give: They aren't here with you." });
    expect([getBalance(db, ACTOR), getBalance(db, 'vael')]).toEqual([120, 0]);
    expect(log).toEqual([]);
  });
});

describe('give_credits through runDo', () => {
  const SAFE: SafetyClassifier = { name: 'stub', complete: (async () => 'SAFE') as Completer };
  const interp = (args: Record<string, unknown>) => {
    const c = (async () => null) as Completer;
    c.withTools = async () => ({ text: null, calls: [call(args)], moderated: false });
    return c;
  };
  async function go(args: Record<string, unknown>, answer: boolean | null, mode?: 'rp') {
    const db = buildWorld();
    const executed: RunnableAction[] = [];
    const asked: string[] = [];
    const done: DoOutcome = { ok: true, privateReply: 'You give 30 credits to Vael.' };
    const r = await runDo({
      db, scene: buildDoScene(db, ACTOR, NOW)!, now: NOW, text: 'give vael some money', voice: 'The Curious',
      interpreter: interp(args), narrator: (async () => null) as Completer, classifiers: [SAFE],
      ask: { choice: async () => 0, yesNo: async (q) => { asked.push(q); return answer; } },
      execute: async (a) => { executed.push(a); return done; },
      vehicleFare: () => null,
      ...(mode ? { mode } : {}),
    });
    return { r, executed, asked };
  }

  it('no amount named: asked for one in words, before any question or game call', async () => {
    const { r, executed, asked } = await go({ person: 'Vael' }, true);
    expect(r).toMatchObject({ stage: 'no-action', privateReply: TEMPLATES.noCredits, publicPost: null });
    expect(asked).toEqual([]);
    expect(executed).toEqual([]);
  });

  it('more than they have, or someone gone: refused before any question (review)', async () => {
    const over = await go({ person: 'Vael', amount: 500 }, true);
    expect(over.r).toMatchObject({ stage: 'no-action', privateReply: 'You only have 120 credits.', publicPost: null });
    expect(over.asked).toEqual([]);
    expect(over.executed).toEqual([]);
  });

  it('/rp turns it down as a game action', async () => {
    const r = await go({ person: 'Vael', amount: 30 }, true, 'rp');
    expect(r.r).toMatchObject({ privateReply: TEMPLATES.rpGameAction('give credits') });
    expect(r.asked).toEqual([]);
    expect(r.executed).toEqual([]);
  });

  it('runs only on 👍', async () => {
    const yes = await go({ person: 'Vael', amount: 30 }, true);
    expect(yes.asked).toEqual(['Give 30 credits to Vael (<@vael>)? You have 120. They are theirs to keep.']);
    expect(yes.executed.map((a) => a.kind)).toEqual(['give_credits']);
    expect(yes.r).toMatchObject({ privateReply: 'You give 30 credits to Vael.', publicPost: null });
    const no = await go({ person: 'Vael', amount: 30 }, false);
    expect(no.executed).toEqual([]);
    expect(no.r).toMatchObject({ stage: 'declined', privateReply: TEMPLATES.declined });
  });
});
