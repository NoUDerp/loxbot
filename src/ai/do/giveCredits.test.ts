/**
 * Giving credits through /do (2026-12-20, the user: "I can't seem to give
 * things with /do or /me"; credits couldn't be given at all). Offered whenever
 * someone is here and the character has credits, whatever they carry; an
 * amount is never guessed; asked 👍 first with the exact amount; the
 * recipient is pinged in the channel without the amount; never narrated.
 */
import { describe, expect, it } from 'vitest';
import { addBalance, getBalance, setPlayerLocation } from '../../db/repositories/players.js';
import type { MovementDeps } from '../../types.js';
import { getFamiliarity } from '../../world/familiarity.js';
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

  function setupItem() {
    const db = buildWorld();
    const movement: MovementDeps = { db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} };
    const run = () => {
      const scene = buildDoScene(db, ACTOR, NOW)!;
      const action = parseDoCall({ name: 'give', args: { person: 'Vael', item: 'Ferrite Ore', quantity: 1 }, raw: '' }, scene) as RunnableAction;
      return executeDoAction(scene, action, { movement, now: NOW, rng: () => 0.5, hooks: evalHooks([]), ask: { choice: async () => null, yesNo: async () => true } });
    };
    return { db, run };
  }

  it('moves the credits, and is narrated without the amount, pinging the recipient (2026-12-21)', async () => {
    const { db, log, run } = setup();
    const out = await run({ person: 'Vael', amount: 30 });
    expect(out).toEqual({
      ok: true,
      narration: { facts: ['Kestrel hands some credits to Vael.'], keep: ['Kestrel', 'Vael'] },
      fallbackLine: '*Kestrel hands some credits to Vael.*',
      summary: '💳 Kestrel → Vael · some credits',
      privateReply: 'You give 30 credits to Vael.',
      ping: 'vael',
    });
    expect(JSON.stringify([out.narration, out.fallbackLine, out.summary])).not.toMatch(/\d/);
    expect([getBalance(db, ACTOR), getBalance(db, 'vael')]).toEqual([90, 30]);
    expect(log).toEqual([]);
  });

  it('the plain lines escape names, so "[x](…)" is never a link; the narrator reads them as they are (review)', async () => {
    const { db, run } = setup();
    db.prepare("UPDATE players SET character_name = '[K](x)' WHERE user_id = ?").run(ACTOR);
    const out = await run({ person: 'Vael', amount: 5 });
    expect(out.fallbackLine).toBe('*\\[K](x) hands some credits to Vael.*');
    expect(out.narration?.keep).toEqual(['[K](x)', 'Vael']);
    expect(out.summary).toBe('💳 \\[K](x) → Vael · some credits');
    const item = setupItem();
    item.db.prepare("UPDATE players SET character_name = '*Bold*' WHERE user_id = ?").run(ACTOR);
    expect((await item.run()).fallbackLine).toBe('*\\*Bold\\* gives Ferrite Ore to Vael.*');
  });

  it("an item gift pings the recipient with its narration too (2026-12-21)", async () => {
    const { run } = setupItem();
    expect(await run()).toMatchObject({ ok: true, ping: 'vael', fallbackLine: '*Kestrel gives Ferrite Ore to Vael.*' });
  });

  it('counts as an exchange of its amount, both ways, as an item gift does (2026-12-21)', async () => {
    const { db, run } = setup();
    addBalance(db, ACTOR, 600);
    const before = [getFamiliarity(db, 'vael', ACTOR), getFamiliarity(db, ACTOR, 'vael')];
    expect((await run({ person: 'Vael', amount: 600 })).ok).toBe(true);
    expect([getFamiliarity(db, 'vael', ACTOR), getFamiliarity(db, ACTOR, 'vael')]).toEqual([before[0] + 12, before[1] + 12]);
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
  async function go(args: Record<string, unknown>, answer: boolean | null, mode?: 'rp', outcome?: DoOutcome, narration: string | null = null) {
    const db = buildWorld();
    const executed: RunnableAction[] = [];
    const asked: string[] = [];
    const done: DoOutcome = { ok: true, privateReply: 'You give 30 credits to Vael.' };
    const r = await runDo({
      db, scene: buildDoScene(db, ACTOR, NOW)!, now: NOW, text: 'give vael some money', voice: 'The Curious',
      interpreter: interp(args), narrator: (async () => narration) as Completer, classifiers: [SAFE],
      ask: { choice: async () => 0, yesNo: async (q) => { asked.push(q); return answer; } },
      execute: async (a) => { executed.push(a); return outcome ?? done; },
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

  const narrated: DoOutcome = { ok: true, privateReply: 'You give 30 credits to Vael.', narration: { facts: ['Kestrel hands some credits to Vael.'], keep: ['Kestrel', 'Vael'] }, fallbackLine: '*Kestrel hands some credits to Vael.*', ping: 'vael' };

  it('a failed gift pings nobody, even with a line to post (review: each guard alone)', async () => {
    const failed = await go({ person: 'Vael', amount: 30 }, true, undefined, { ...narrated, ok: false, privateReply: 'Cannot give: …' });
    expect(failed.r.ping).toBeUndefined();
  });

  it('a gift with nothing to post pings nobody', async () => {
    const silent = await go({ person: 'Vael', amount: 30 }, true, undefined, { ok: true, privateReply: 'You give 30 credits to Vael.', ping: 'vael' });
    expect(silent.r.publicPost).toBeNull();
    expect(silent.r.ping).toBeUndefined();
  });

  it('a narration that brings in a number posts the plain line instead', async () => {
    const { r } = await go({ person: 'Vael', amount: 30 }, true, undefined, narrated, "Kestrel counts 20 credits into Vael's palm.");
    expect(r.publicPost).toBe('*Kestrel hands some credits to Vael.*');
    const ok = await go({ person: 'Vael', amount: 30 }, true, undefined, narrated, "Kestrel presses a few credits into Vael's palm.");
    expect(ok.r.publicPost).toContain('presses a few credits');
  });

  it("the recipient is pinged only with a post, and only after it ran (2026-12-21)", async () => {
    const yes = await go({ person: 'Vael', amount: 30 }, true, undefined, narrated);
    expect(yes.r.publicPost).toBe('*Kestrel hands some credits to Vael.*'); // the stub narrator writes nothing
    expect(yes.r.ping).toBe('vael');
    const no = await go({ person: 'Vael', amount: 30 }, false, undefined, narrated);
    expect(no.r.ping).toBeUndefined();
    const failed = await go({ person: 'Vael', amount: 30 }, true, undefined, { ok: false, privateReply: 'Cannot give: …', ping: 'vael' });
    expect(failed.r.ping).toBeUndefined();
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
