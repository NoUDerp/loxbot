/**
 * Risky actions through `/do` (spec step 4): the scene, the tools, exact
 * person matching, and the one confirmation gate — nothing risky runs without
 * the player's 👍.
 */
import { describe, expect, it } from 'vitest';
import { listAudit } from '../../db/repositories/aiAudit.js';
import { addGamblingLocation, setWantedDurationMs, setWantedFine, setStealChance } from '../../db/repositories/config.js';
import { defineItem } from '../../db/repositories/itemDefs.js';
import { createPlayer } from '../../db/repositories/players.js';
import { upsertShopItem } from '../../db/repositories/shopItems.js';
import type { Db } from '../../types.js';
import { markWanted } from '../../world/law.js';
import { ACTOR, NOW, buildWorld } from '../doEval/world.js';
import type { Completer, ToolCall } from '../llmClient.js';
import type { SafetyClassifier } from '../safety/classifier.js';
import type { DoOutcome, RunnableAction } from './execute.js';
import { confirmRisky, RISKY } from './risky.js';
import { TEMPLATES } from './prompts.js';
import { runDo } from './run.js';
import { buildDoScene, sceneText } from './scene.js';
import { doTools, parseDoCall } from './tools.js';

const call = (name: string, args: Record<string, unknown>): ToolCall => ({ name, args, raw: JSON.stringify(args) });
const enumOf = (db: Db, tool: string, arg: string) => {
  const t = doTools(buildDoScene(db, ACTOR, NOW)!).find((x) => x.name === tool);
  return t ? (t.parameters as { properties: Record<string, { enum?: string[] }> }).properties[arg]?.enum : undefined;
};
const wanted = (db: Db, userId: string) => markWanted(db, { userId, crime: 'theft', finable: 1, fine: 100, victimId: null }, NOW - 1000);

describe('the scene for risky actions', () => {
  it('marks who is wanted, lists the shop with prices and stock, and says whether gambling is possible', () => {
    const db = buildWorld();
    wanted(db, 'doran');
    const scene = buildDoScene(db, ACTOR, NOW)!;
    expect(scene.people?.find((p) => p.name === 'Doran')).toMatchObject({ userId: 'doran', wanted: true });
    expect(scene.people?.find((p) => p.name === 'Vael')).toMatchObject({ wanted: false });
    expect(scene.forSale.map((e) => [e.name, e.price, e.stock])).toEqual([['Hand Lamp', 25, 20], ['Ration Bar', 6, 20]]);
    // The shop buys Ferrite Ore, and the actor carries some: only what is carried can be sold.
    expect(scene.buying.map((e) => [e.name, e.price])).toEqual([['Ferrite Ore', 5]]);
    expect(scene.gambling).toBe(false);
    const text = sceneText(scene);
    expect(text).toContain('Doran (wanted)');
    expect(text).toContain('For sale here: Hand Lamp (25 credits each, 20 in stock), Ration Bar (6 credits each, 20 in stock)');
    expect(text).toContain('The shop here buys: Ferrite Ore (5 credits each)');
    expect(text).toContain('Gambling here: none');
    addGamblingLocation(db, 'main-complex');
    expect(sceneText(buildDoScene(db, ACTOR, NOW)!)).toContain('Gambling here: coin flip, dice');
  });

  it("knows every item in the game for a trade's wanted side, never the other character's inventory", () => {
    const db = buildWorld();
    const scene = buildDoScene(db, ACTOR, NOW)!;
    expect(scene.allItems.map((i) => i.name)).toEqual(expect.arrayContaining(['Data Shard', 'Glow Gland', 'Ration Bar']));
    expect(sceneText(scene)).not.toContain('Data Shard'); // Doran's, and not for sale: the scene text never lists it
  });
});

describe('the scene for risky actions — review fixes', () => {
  it('counts whole items in stock only, and leaves out what is sold out (stock is fractional while it restocks)', () => {
    const db = buildWorld();
    const shop = { location_id: 'main-complex', max_stock: 50, restock_rate: 0, last_update_at: NOW };
    upsertShopItem(db, { ...shop, item_id: 'ration-bar', stock: 2.5, buy_price: 6, sell_price: 0 });
    upsertShopItem(db, { ...shop, item_id: 'hand-lamp', stock: 0.6, buy_price: 25, sell_price: 0 });
    const s = buildDoScene(db, ACTOR, NOW)!;
    expect(s.forSale.map((e) => [e.name, e.stock])).toEqual([['Ration Bar', 2]]);
    expect(sceneText(s)).toContain('Ration Bar (6 credits each, 2 in stock)');
    expect(parseDoCall(call('buy', { item: 'Ration Bar', quantity: 10 }), s)).toMatchObject({ quantity: 2 });
  });

  it("never shows a game id to players: two items with one name keep it in what's posted; a trade can't ask for a unique item", () => {
    const db = buildWorld();
    defineItem(db, { id: 'iron-ore', name: 'Ferrite Ore', description: '', rarity: 'common', value: 3, kind: 'material', is_unique: 0, max_stack: 0 });
    defineItem(db, { id: 'old-sword', name: 'Old Sword', description: '', rarity: 'rare', value: 90, kind: 'weapon', is_unique: 1, max_stack: 0 });
    const s = buildDoScene(db, ACTOR, NOW)!;
    const labels = s.allItems.map((i) => i.name);
    expect(labels).toEqual(expect.arrayContaining(['Ferrite Ore (ferrite-ore)', 'Ferrite Ore (iron-ore)']));
    expect(labels).not.toContain('Old Sword');
    const t = parseDoCall(call('trade', { person: 'Doran', offer: 'Ferrite Ore', want: 'Ferrite Ore (iron-ore)' }), s);
    expect(t).toMatchObject({ wantItemId: 'iron-ore', want: 'Ferrite Ore' });
  });
});

describe('the risky tools', () => {
  it('offers each only when it can apply, with the game names as enums', () => {
    const db = buildWorld();
    const names = () => doTools(buildDoScene(db, ACTOR, NOW)!).map((t) => t.name);
    expect(names()).toEqual(expect.arrayContaining(['buy', 'sell', 'give', 'steal', 'trade', 'accuse']));
    expect(names()).not.toContain('gamble');
    expect(names()).not.toContain('apprehend'); // no one here is wanted
    expect(enumOf(db, 'buy', 'item')).toEqual(['Hand Lamp', 'Ration Bar']);
    expect(enumOf(db, 'sell', 'item')).toEqual(['Ferrite Ore']);
    expect(enumOf(db, 'steal', 'person')).toEqual(['Vael', 'Doran']);
    expect(enumOf(db, 'trade', 'want')).toEqual(expect.arrayContaining(['Data Shard', 'Glow Gland']));
    wanted(db, 'doran');
    addGamblingLocation(db, 'main-complex');
    expect(names()).toEqual(expect.arrayContaining(['gamble', 'apprehend']));
    expect(enumOf(db, 'apprehend', 'person')).toEqual(['Doran']);
  });

  it('offers no person tool when no one else is here, and no sell when nothing carried is bought', () => {
    const db = buildWorld();
    const scene = { ...buildDoScene(db, ACTOR, NOW)!, present: [], people: [], buying: [] };
    const names = doTools(scene).map((t) => t.name);
    for (const t of ['give', 'steal', 'trade', 'accuse', 'apprehend', 'sell']) expect(names).not.toContain(t);
  });

  it('lets clarify ask only about one-target actions', () => {
    const db = buildWorld();
    addGamblingLocation(db, 'main-complex');
    const clarify = doTools(buildDoScene(db, ACTOR, NOW)!).find((t) => t.name === 'clarify')!;
    const actions = (clarify.parameters as { properties: { action: { enum: string[] } } }).properties.action.enum;
    expect(actions).toEqual(expect.arrayContaining(['buy', 'sell', 'steal', 'accuse']));
    for (const t of ['give', 'trade', 'gamble']) expect(actions).not.toContain(t);
    const s = buildDoScene(db, ACTOR, NOW)!;
    expect(parseDoCall(call('clarify', { action: 'steal', options: ['Vael', 'Doran'] }), s)).toMatchObject({
      kind: 'clarify', action: 'steal', options: [{ kind: 'steal', person: { name: 'Vael' } }, { kind: 'steal', person: { name: 'Doran' } }],
    });
    expect(parseDoCall(call('clarify', { action: 'give', options: ['Vael', 'Doran'] }), s)).toEqual({ kind: 'invalid', reason: 'unusable clarify' });
  });
});

describe('parsing risky calls', () => {
  const db = buildWorld();
  addGamblingLocation(db, 'main-complex');
  const s = buildDoScene(db, ACTOR, NOW)!;

  it('matches people exactly — no plural or "the" forms — and never a name that two characters share', () => {
    expect(parseDoCall(call('steal', { person: 'vael' }), s)).toMatchObject({ kind: 'steal', person: { name: 'Vael', userId: 'vael' } });
    expect(parseDoCall(call('steal', { person: 'Vaels' }), s)).toEqual({ kind: 'invalid', reason: 'unknown person' });
    expect(parseDoCall(call('accuse', { person: 'the Vael' }), s)).toEqual({ kind: 'invalid', reason: 'unknown person' });
    const twins = buildWorld();
    createPlayer(twins, { userId: 'vael2', characterName: 'Vael', species: 'human', locationId: 'main-complex', now: 0 });
    const t = buildDoScene(twins, ACTOR, NOW)!;
    expect(t.people?.map((p) => p.label)).toEqual(['Vael (1)', 'Doran', 'Vael (2)']);
    expect(parseDoCall(call('steal', { person: 'Vael' }), t)).toEqual({ kind: 'invalid', reason: 'unknown person' });
    expect(parseDoCall(call('steal', { person: 'Vael (2)' }), t)).toMatchObject({ person: { userId: 'vael2' } });
  });

  it('never lets a label slide onto another character whose name reads the same once spaces and brackets go (review)', () => {
    const db = buildWorld();
    createPlayer(db, { userId: 'mira-a', characterName: 'Mira', species: 'human', locationId: 'main-complex', now: 0 });
    createPlayer(db, { userId: 'mira-b', characterName: 'Mira', species: 'human', locationId: 'main-complex', now: 0 });
    createPlayer(db, { userId: 'mira-1', characterName: 'Mira 1', species: 'human', locationId: 'main-complex', now: 0 });
    const t = buildDoScene(db, ACTOR, NOW)!;
    expect(parseDoCall(call('steal', { person: 'Mira (1)' }), t)).toMatchObject({ person: { userId: 'mira-a' } });
    expect(parseDoCall(call('steal', { person: 'mira (1)' }), t)).toMatchObject({ person: { userId: 'mira-a' } });
    expect(parseDoCall(call('steal', { person: 'Mira 1' }), t)).toMatchObject({ person: { userId: 'mira-1' } });
    expect(parseDoCall(call('steal', { person: 'mira1' }), t)).toEqual({ kind: 'invalid', reason: 'unknown person' });
  });

  it('carries no "how" for actions that are never narrated (steal, accuse, apprehend): nothing to screen', () => {
    wanted(db, 'doran');
    const w = buildDoScene(db, ACTOR, NOW)!;
    for (const name of ['steal', 'accuse', 'apprehend']) {
      const tool = doTools(w).find((x) => x.name === name)!;
      expect(Object.keys((tool.parameters as { properties: object }).properties)).toEqual(['person']);
      expect(parseDoCall(call(name, { person: 'Doran', manner: 'quietly' }), w)).not.toHaveProperty('manner');
    }
  });

  it('reads buy, sell, give, gamble, trade, accuse and apprehend with their prices and quantities', () => {
    expect(parseDoCall(call('buy', { item: 'ration bar', quantity: 2 }), s)).toMatchObject({ kind: 'buy', itemId: 'ration-bar', item: 'Ration Bar', quantity: 2, unitPrice: 6 });
    expect(parseDoCall(call('buy', { item: 'Ration Bar', quantity: 500 }), s)).toMatchObject({ quantity: 20 }); // no more than the stock
    expect(parseDoCall(call('sell', { item: 'Ferrite Ore', quantity: 9 }), s)).toMatchObject({ kind: 'sell', itemId: 'ferrite-ore', quantity: 4, unitPrice: 5 });
    expect(parseDoCall(call('give', { person: 'Vael', item: 'Ferrite Ore', quantity: 2 }), s)).toMatchObject({ kind: 'give', person: { userId: 'vael' }, item: { name: 'Ferrite Ore' }, quantity: 2 });
    expect(parseDoCall(call('give', { person: 'Vael', item: 'Glow Gland' }), s)).toEqual({ kind: 'invalid', reason: 'unknown item' });
    expect(parseDoCall(call('gamble', { game: 'dice', bet: 20 }), s)).toMatchObject({ kind: 'gamble', game: 'dice', bet: 20 });
    expect(parseDoCall(call('gamble', { game: 'coinflip', bet: '15' }), s)).toMatchObject({ bet: 15 });
    expect(parseDoCall(call('gamble', { game: 'coinflip' }), s)).toMatchObject({ bet: null });
    expect(parseDoCall(call('gamble', { game: 'coinflip', bet: -5 }), s)).toMatchObject({ bet: null });
    expect(parseDoCall(call('gamble', { game: 'roulette', bet: 5 }), s)).toEqual({ kind: 'invalid', reason: 'unknown game' });
    expect(parseDoCall(call('trade', { person: 'Doran', offer: 'Ferrite Ore', offer_quantity: 2, want: 'Data Shard' }), s)).toMatchObject({
      kind: 'trade', person: { userId: 'doran' }, offer: { name: 'Ferrite Ore' }, offerQuantity: 2, wantItemId: 'data-shard', want: 'Data Shard', wantQuantity: 1,
    });
    expect(parseDoCall(call('accuse', { person: 'Doran' }), s)).toMatchObject({ kind: 'accuse', person: { userId: 'doran' } });
    expect(parseDoCall(call('apprehend', { person: 'Doran' }), s)).toEqual({ kind: 'invalid', reason: 'unknown person' }); // not wanted
  });
});

describe('confirmRisky — pay_fine (2026-12-18)', () => {
  it('asks with the fine and the balance when the game would take it; otherwise no question (the game says why)', () => {
    const db = buildWorld();
    // runDo puts the live fine on the action (none: no fine can settle it).
    const q = (fine?: number) => {
      markWanted(db, { userId: ACTOR, crime: 'theft', finable: 1, fine: fine ?? 10, victimId: null }, NOW - 1000);
      const s = buildDoScene(db, ACTOR, NOW)!;
      return confirmRisky(db, s, { ...(parseDoCall(call('pay_fine', {}), s) as RunnableAction), ...(fine === undefined ? {} : { fine }) } as RunnableAction);
    };
    expect(q(100)).toBe('Pay your fine of 100 credits? You have 120. You will no longer be wanted.');
    expect(q(121)).toBeNull();
    expect(q()).toBeNull();
  });
});

describe('confirmRisky', () => {
  const db = buildWorld();
  addGamblingLocation(db, 'main-complex');
  wanted(db, 'doran');
  setStealChance(db, 0.4);
  setWantedDurationMs(db, 30 * 60_000);
  setWantedFine(db, 80);
  const s = buildDoScene(db, ACTOR, NOW)!;
  const ask = (name: string, args: Record<string, unknown>) => confirmRisky(db, s, parseDoCall(call(name, args), s) as RunnableAction);

  it('says exactly what will happen, with the numbers from the config and the mention of who is meant', () => {
    expect(ask('buy', { item: 'Ration Bar', quantity: 2 })).toBe('Buy 2× Ration Bar for 12 credits (6 each)? You have 120.');
    expect(ask('sell', { item: 'Ferrite Ore', quantity: 4 })).toBe('Sell 4× Ferrite Ore to the shop for 20 credits (5 each)?');
    expect(ask('give', { person: 'Vael', item: 'Ferrite Ore' })).toBe('Give Ferrite Ore to Vael (<@vael>)? It is theirs to keep.');
    expect(ask('gamble', { game: 'coinflip', bet: 20 })).toBe('Bet 20 credits on a coin flip? Win +18 credits, lose 20 (1 chance in 2).');
    expect(ask('gamble', { game: 'dice', bet: 10 })).toBe('Bet 10 credits on a dice roll? Win +47 credits, lose 10 (1 chance in 6).');
    expect(ask('steal', { person: 'Vael' })).toBe("Try to steal from Vael (<@vael>)? 40% chance. If you're caught you're wanted for 30 minutes (fine 80 credits), and it's announced in the channel.");
    expect(ask('accuse', { person: 'Vael' })).toBe('Accuse Vael (<@vael>) of a crime? They become wanted for 30 minutes, and anyone can then apprehend them, which kills their character. It\'s announced in the channel.');
    expect(ask('apprehend', { person: 'Doran' })).toBe('Apprehend Doran (<@doran>)? This kills their character: they wake at the respawn point and their belongings stay here for anyone to take. It\'s announced in the channel.');
    expect(ask('trade', { person: 'Doran', offer: 'Ferrite Ore', offer_quantity: 2, want: 'Data Shard' })).toBe(
      'Offer Doran (<@doran>) 2× Ferrite Ore for 1× Data Shard? They are asked in the channel and have 2 minutes to answer.',
    );
  });

  it('has nothing to ask for the safe actions', () => {
    expect(ask('consume', { item: 'Ration Bar', verb: 'eat' })).toBeNull();
    expect(ask('look', {})).toBeNull();
  });
});

describe('the confirmation gate in runDo', () => {
  const SAFE: SafetyClassifier = { name: 'stub', complete: (async () => 'SAFE') as Completer };
  const interp = (name: string, args: Record<string, unknown>) => {
    const c = (async () => null) as Completer;
    c.withTools = async () => ({ text: null, calls: [{ name, args, raw: JSON.stringify(args) }], moderated: false });
    return c;
  };
  const done: DoOutcome = { ok: true, privateReply: 'Done.' };

  async function go(name: string, args: Record<string, unknown>, answer: boolean | null, viaClarify = false) {
    const db = buildWorld();
    addGamblingLocation(db, 'main-complex');
    wanted(db, 'doran');
    const executed: RunnableAction[] = [];
    const asked: string[] = [];
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const target = (args.person ?? args.item) as string;
    const r = await runDo({
      db, scene, now: NOW, text: 'do the thing', voice: 'The Curious',
      interpreter: viaClarify ? interp('clarify', { action: name, options: [target, target] }) : interp(name, args),
      narrator: (async () => null) as Completer,
      classifiers: [SAFE],
      ask: { choice: async () => 0, yesNo: async (q) => { asked.push(q); return answer; } },
      execute: async (a) => { executed.push(a); return done; },
      vehicleFare: () => null,
    });
    return { r, executed, asked, audit: listAudit(db)[0] };
  }

  const CASES: [string, Record<string, unknown>, boolean][] = [
    ['buy', { item: 'Ration Bar' }, true],
    ['sell', { item: 'Ferrite Ore' }, true],
    ['give', { person: 'Vael', item: 'Ferrite Ore' }, false],
    ['give_credits', { person: 'Vael', amount: 10 }, false],
    ['gamble', { game: 'coinflip', bet: 5 }, false],
    ['steal', { person: 'Vael' }, true],
    ['trade', { person: 'Doran', offer: 'Ferrite Ore', want: 'Data Shard' }, false],
    ['accuse', { person: 'Vael' }, true],
    ['apprehend', { person: 'Doran' }, true],
  ];

  it('covers every risky kind', () => {
    expect(CASES.map((c) => c[0]).sort()).toEqual([...RISKY].sort());
  });

  for (const [name, args, clarifiable] of CASES) {
    it(`${name}: runs only on 👍 — 👎 or no answer runs nothing${clarifiable ? ', through clarify too' : ''}`, async () => {
      for (const viaClarify of clarifiable ? [false, true] : [false]) {
        const yes = await go(name, args, true, viaClarify);
        expect(yes.asked).toHaveLength(1);
        expect(yes.executed.map((a) => a.kind)).toEqual([name]);
        const no = await go(name, args, false, viaClarify);
        expect(no.executed).toEqual([]);
        expect(no.r).toMatchObject({ stage: 'declined', privateReply: TEMPLATES.declined, publicPost: null });
        const silent = await go(name, args, null, viaClarify);
        expect(silent.executed).toEqual([]);
        expect(silent.r).toMatchObject({ stage: 'timed-out', publicPost: null });
      }
    });
  }

  it('asks for an amount when a bet has none, before any question or game call', async () => {
    const { r, executed, asked } = await go('gamble', { game: 'dice' }, true);
    expect(r).toMatchObject({ stage: 'no-action', privateReply: TEMPLATES.noBet, publicPost: null });
    expect(asked).toEqual([]);
    expect(executed).toEqual([]);
  });

  it('posts the plain line when the narration brings in an amount the event lacks (review: "wins 9000 credits")', async () => {
    const db = buildWorld();
    addGamblingLocation(db, 'main-complex');
    const won: DoOutcome = {
      ok: true,
      narration: { facts: ['Kestrel bets 20 credits on a coin flip at Main Complex and wins 18 credits.'], keep: ['Kestrel'] },
      fallbackLine: '*Kestrel bets 20 credits on a coin flip and wins 18 credits.*',
      privateReply: 'You win 18 credits. Balance: 138.',
    };
    const narrate = (text: string) => {
      const c = (async () => text) as Completer;
      c.detailed = async () => ({ text, moderated: false });
      return c;
    };
    const base = {
      db, scene: buildDoScene(db, ACTOR, NOW)!, now: NOW, text: 'bet 20 on a coin flip', voice: 'The Curious',
      interpreter: interp('gamble', { game: 'coinflip', bet: 20 }), classifiers: [SAFE],
      ask: { choice: async () => 0, yesNo: async () => true }, execute: async () => won, vehicleFare: () => null,
    };
    const bad = await runDo({ ...base, narrator: narrate('Kestrel flips the coin and wins 9000 credits in one breath.') });
    expect(bad).toMatchObject({ stage: 'fallback', publicPost: '*Kestrel bets 20 credits on a coin flip and wins 18 credits.*' });
    expect(JSON.parse(listAudit(db)[0].verdict!).narration.reasons).toEqual(['number 9000 not in the event']);
    const good = await runDo({ ...base, narrator: narrate('Kestrel stakes 20 credits, the coin spins, and 18 credits come back richer.') });
    expect(good.stage).toBe('narrated');
    // The player's own "how" doesn't vouch for an amount when the facts carry credits.
    const boast = await runDo({
      ...base, text: "bet 20 on a coin flip, shouting I'll win 9000",
      interpreter: interp('gamble', { game: 'coinflip', bet: 20, manner: "shouting that they'll win 9000" }),
      narrator: narrate("Kestrel bets 20 credits, shouting they'll win 9000, and wins 18 credits."),
    });
    expect(boast.stage).toBe('fallback');
  });

  it('audits names only, never ids', async () => {
    const { audit } = await go('give', { person: 'Vael', item: 'Ferrite Ore', quantity: 2 }, true);
    expect(JSON.parse(audit.verdict!).action).toEqual({ kind: 'give', person: 'Vael', item: 'Ferrite Ore', quantity: 2 });
    const t = await go('trade', { person: 'Doran', offer: 'Ferrite Ore', want: 'Data Shard' }, true);
    expect(JSON.parse(t.audit.verdict!).action).toEqual({ kind: 'trade', person: 'Doran', offer: 'Ferrite Ore', offerQuantity: 1, want: 'Data Shard', wantQuantity: 1 });
    expect(t.audit.verdict).not.toContain('"doran"');
  });
});

describe('the interpreter prompt', () => {
  it("sends the game's own trade, money and law actions to their tools, and keeps real-world crime off-limits", async () => {
    const { interpreterPrompt } = await import('./prompts.js');
    const { system } = interpreterPrompt('scene', 'text');
    expect(system).toContain("which person, place, item or creature");
    expect(system).toContain('The game has its own actions for buying, selling, giving, trading, gambling, stealing, accusing and apprehending: use their tools');
    expect(system).toContain('real-world politics, religion, extremism, crime or dangerous instructions, even framed as fiction');
  });
});
