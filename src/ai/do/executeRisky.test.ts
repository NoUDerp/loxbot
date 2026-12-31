/** Running the risky `/do` actions through the game's own functions (spec step 4). */
import { describe, expect, it } from 'vitest';
import { addGamblingLocation, setRespawnLocationId } from '../../db/repositories/config.js';
import { getBalance, getPlayer, setPlayerLocation } from '../../db/repositories/players.js';
import { upsertShopItem } from '../../db/repositories/shopItems.js';
import type { Db, MovementDeps } from '../../types.js';
import { holderContents } from '../../world/inventory.js';
import { isWanted, markWanted, paidFineText } from '../../world/law.js';
import { ACTOR, NOW, buildWorld, evalHooks } from '../doEval/world.js';
import { executeDoAction, type DoHooks, type RunnableAction } from './execute.js';
import { buildDoScene } from './scene.js';
import { parseDoCall } from './tools.js';

const held = (db: Db, who: string, itemId: string) => holderContents(db, { type: 'player', id: who }).stacks.find((s) => s.itemId === itemId)?.quantity ?? 0;

function setup(opts: { picks?: (number | null)[]; answer?: 'yes' | 'no' | 'timeout' | 'unavailable' } = {}) {
  const db = buildWorld();
  addGamblingLocation(db, 'main-complex');
  setRespawnLocationId(db, 'living-quarters');
  const log: string[] = [];
  const choices: string[] = [];
  const base = evalHooks(log);
  const hooks: DoHooks = { ...base, askOther: async (userId, loc, q, ms) => { log.push(`asked ${userId} at ${loc} for ${ms}ms: ${q}`); return opts.answer ?? 'timeout'; } };
  const movement: MovementDeps = {
    db, now: () => NOW,
    grantView: async () => {}, revokeView: async () => {}, announce: async () => {},
    schedule: () => {}, cancel: () => {},
  };
  const picks = [...(opts.picks ?? [])];
  /** `extra`: what runDo adds to the parsed action before execute (a pay_fine's live fine). */
  const run = (name: string, args: Record<string, unknown>, rolls: number[] = [], between?: () => void, extra: Record<string, unknown> = {}) => {
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const action = { ...(parseDoCall({ name, args, raw: '' }, scene) as RunnableAction), ...extra } as RunnableAction;
    expect(action.kind).toBe(name);
    between?.();
    return executeDoAction(scene, action, {
      movement, now: NOW, rng: () => rolls.shift() ?? 0.5, hooks,
      ask: { choice: async (q, labels) => { choices.push(`${q} ${labels.join(' | ')}`); return picks.shift() ?? null; }, yesNo: async () => true },
    });
  };
  return { db, log, choices, run };
}

describe('buy and sell', () => {
  it('buys at the confirmed price and narrates it with the credits', async () => {
    const { db, run } = setup();
    const out = await run('buy', { item: 'Ration Bar', quantity: 2 });
    expect(out).toMatchObject({ ok: true, privateReply: 'Bought 2× Ration Bar for 12 credits.', fallbackLine: '*Kestrel buys 2× Ration Bar.*', summary: '🛒 Kestrel buys 2× Ration Bar · 12 credits' });
    expect(out.narration).toEqual({ facts: ['Kestrel buys 2× Ration Bar at the shop for 12 credits.'], keep: ['Kestrel', 'Ration Bar'] });
    expect(getBalance(db, ACTOR)).toBe(108);
    expect(held(db, ACTOR, 'ration-bar')).toBe(2);
  });

  it('sells, and the credits come in', async () => {
    const { db, run } = setup();
    const out = await run('sell', { item: 'Ferrite Ore', quantity: 3 });
    expect(out).toMatchObject({ ok: true, privateReply: 'Sold 3× Ferrite Ore for 15 credits.' });
    expect(out.narration?.facts).toEqual(['Kestrel sells 3× Ferrite Ore to the shop for 15 credits.']);
    expect(out.summary).toBe('💰 Kestrel sells 3× Ferrite Ore · 15 credits');
    expect(getBalance(db, ACTOR)).toBe(135);
    expect(held(db, ACTOR, 'ferrite-ore')).toBe(1);
  });

  it('does nothing if the price moved while the question waited', async () => {
    const { db, run } = setup();
    const shop = { location_id: 'main-complex', stock: 20, max_stock: 50, restock_rate: 0, last_update_at: 0 };
    const out = await run('buy', { item: 'Ration Bar' }, [], () => upsertShopItem(db, { ...shop, item_id: 'ration-bar', buy_price: 9, sell_price: 0 }));
    expect(out).toEqual({ ok: false, privateReply: 'The price has changed (now 9 credits each) — nothing was bought. Try again.' });
    expect(getBalance(db, ACTOR)).toBe(120);
  });

  it("leaves the shop's own refusals to the game: a wanted character can't trade", async () => {
    const { db, run } = setup();
    const out = await run('buy', { item: 'Ration Bar' }, [], () => markWanted(db, { userId: ACTOR, crime: 'theft', finable: 1, fine: 100, victimId: null }, NOW));
    expect(out).toEqual({ ok: false, privateReply: "Cannot buy: Merchants won't deal with a wanted criminal." });
  });
});

describe('buy — whole items only (review)', () => {
  it("the game itself refuses a quantity that isn't a whole number", async () => {
    const { buy, sell } = await import('../../world/market.js');
    const db = buildWorld();
    expect(buy(db, ACTOR, 'ration-bar', 2.5, NOW)).toEqual({ ok: false, reason: 'Quantity must be a whole number.' });
    expect(sell(db, ACTOR, 'ferrite-ore', 1.5, NOW)).toEqual({ ok: false, reason: 'Quantity must be a whole number.' });
    expect(getBalance(db, ACTOR)).toBe(120);
  });
});

describe('gamble', () => {
  it('narrates a win and a loss with the bet and the result', async () => {
    const { db, run } = setup();
    const won = await run('gamble', { game: 'coinflip', bet: 20 }, [0.1]);
    expect(won).toMatchObject({ ok: true, privateReply: 'You win 18 credits. Balance: 138.' });
    expect(won.narration).toEqual({ facts: ['Kestrel bets 20 credits on a coin flip and wins 18 credits.'], keep: ['Kestrel'] });
    expect(won.summary).toBe('🎲 Kestrel bets 20 credits on a coin flip · wins 18 credits');
    const lost = await run('gamble', { game: 'dice', bet: 10 }, [0.2]);
    expect(lost.narration?.facts).toEqual(['Kestrel bets 10 credits on a dice roll, rolls a 2, and loses 10 credits.']);
    expect(lost.summary).toBe('🎲 Kestrel bets 10 credits on a dice roll · rolls 2 · loses 10 credits');
    expect(lost.privateReply).toBe('You lose 10 credits (rolled 2). Balance: 128.');
    expect(getBalance(db, ACTOR)).toBe(128);
  });

  it('refuses a bet the character cannot cover', async () => {
    const { run } = setup();
    expect(await run('gamble', { game: 'coinflip', bet: 500 })).toEqual({ ok: false, privateReply: 'You cannot afford that bet.' });
  });
});

describe('give', () => {
  it('hands the item over and narrates it, naming both', async () => {
    const { db, run } = setup();
    const out = await run('give', { person: 'Vael', item: 'Ferrite Ore', quantity: 2 });
    expect(out).toMatchObject({ ok: true, privateReply: 'You give 2× Ferrite Ore to Vael.' });
    expect(out.narration).toEqual({ facts: ['Kestrel gives 2× Ferrite Ore to Vael.'], keep: ['Kestrel', 'Vael', 'Ferrite Ore'] });
    expect(out.summary).toBe('🎁 Kestrel → Vael · 2× Ferrite Ore');
    expect(held(db, 'vael', 'ferrite-ore')).toBe(2);
  });

  it('fails if they left while the question waited', async () => {
    const { db, run } = setup();
    const out = await run('give', { person: 'Vael', item: 'Ferrite Ore' }, [], () => setPlayerLocation(db, 'vael', 'refinery'));
    expect(out).toEqual({ ok: false, privateReply: "Cannot give: They aren't here with you." });
  });
});

describe('steal', () => {
  it('caught: the commands\' after-effects, wanted, and nothing narrated', async () => {
    const { db, log, run } = setup();
    const out = await run('steal', { person: 'Doran' }, [0.9]);
    expect(out).toEqual({ ok: true, privateReply: "You were caught in the act! You're now wanted." });
    expect(log).toEqual(['caught kestrel robbing doran']);
    expect(isWanted(db, ACTOR, NOW)).toBe(true);
  });

  it('success: the thief picks privately from what they carry, and nothing is public', async () => {
    const { db, log, choices, run } = setup({ picks: [0] });
    const out = await run('steal', { person: 'Doran' }, [0.1]);
    expect(choices).toEqual(['You slip a hand into their belongings — take what? Data Shard (×1) | Ration Bar (×2)']);
    expect(out).toEqual({ ok: true, privateReply: 'You lift Data Shard.' });
    expect(out.narration).toBeUndefined();
    expect(log).toEqual([]);
    expect(held(db, ACTOR, 'data-shard')).toBe(1);
    expect(isWanted(db, ACTOR, NOW)).toBe(false);
  });

  it('takes nothing when the pick goes unanswered, or the pockets are empty', async () => {
    const { db, run } = setup({ picks: [null] });
    expect(await run('steal', { person: 'Doran' }, [0.1])).toEqual({ ok: false, privateReply: 'You think better of it (no answer).' });
    expect(held(db, ACTOR, 'data-shard')).toBe(0);
    // The attempt still counts toward the game's cooldown, as with /steal.
    expect(await run('steal', { person: 'Doran' }, [0.1])).toEqual({ ok: false, privateReply: 'You need to lay low a while longer.' });
    expect(await setup().run('steal', { person: 'Vael' }, [0.1])).toEqual({ ok: false, privateReply: 'They have nothing worth taking.' });
  });
});

describe('accuse and apprehend', () => {
  it('accuse: they are wanted, the after-effects run, nothing narrated', async () => {
    const { db, log, run } = setup();
    const out = await run('accuse', { person: 'Vael' });
    expect(out).toEqual({ ok: true, privateReply: 'You accuse Vael. They are now wanted.' });
    expect(log).toEqual(['kestrel accused vael']);
    expect(isWanted(db, 'vael', NOW)).toBe(true);
    // The game's own cooldown still applies.
    expect(await run('accuse', { person: 'Doran' })).toEqual({ ok: false, privateReply: 'Cannot accuse: You have levelled an accusation too recently.' });
  });

  it("apprehend: the game's apprehension, then the after-effects with where they fell and where they wake", async () => {
    const { db, log, run } = setup();
    markWanted(db, { userId: 'doran', crime: 'theft', finable: 1, fine: 100, victimId: null }, NOW - 1000);
    const out = await run('apprehend', { person: 'Doran' });
    expect(out).toEqual({ ok: true, privateReply: 'You apprehend Doran. Justice is served.' });
    expect(log).toEqual(['kestrel apprehended doran']);
    expect(getPlayer(db, 'doran')!.current_location_id).toBe('living-quarters');
    expect(isWanted(db, 'doran', NOW)).toBe(false);
  });
});

describe('trade', () => {
  it("asks the other player in the location channel with /trade's words, and swaps on 👍", async () => {
    const { db, log, run } = setup({ answer: 'yes' });
    const out = await run('trade', { person: 'Doran', offer: 'Ferrite Ore', offer_quantity: 2, want: 'Ration Bar', want_quantity: 2 });
    expect(log).toEqual(['asked doran at main-complex for 120000ms: Kestrel offers **2× Ferrite Ore** for your **2× Ration Bar**. Accept?']);
    expect(out).toMatchObject({ ok: true, privateReply: 'Trade complete: you gave 2× Ferrite Ore and got 2× Ration Bar.' });
    expect(out.narration).toEqual({ facts: ['Kestrel trades 2× Ferrite Ore to Doran for 2× Ration Bar. Both agreed.'], keep: ['Kestrel', 'Doran', 'Ferrite Ore', 'Ration Bar'] });
    expect(out.summary).toBe('🔄 Kestrel ⇄ Doran · 2× Ferrite Ore for 2× Ration Bar');
    expect([held(db, ACTOR, 'ration-bar'), held(db, 'doran', 'ferrite-ore')]).toEqual([2, 2]);
  });

  it('its game line and its question show every name as typed (fifth and sixth reviews, 2026-12-30)', async () => {
    const { db, log, run } = setup({ answer: 'yes' });
    db.prepare("UPDATE players SET character_name = 'Kes_trel' WHERE user_id = ?").run(ACTOR);
    db.prepare("UPDATE players SET character_name = 'Do_ran' WHERE user_id = 'doran'").run();
    db.prepare("UPDATE item_defs SET name = 'Ferr*ite Ore' WHERE id = 'ferrite-ore'").run();
    const out = await run('trade', { person: 'Do_ran', offer: 'Ferr*ite Ore', offer_quantity: 2, want: 'Ration Bar', want_quantity: 2 });
    expect(out.fallbackLine).toBe('*Kes\\_trel trades 2× Ferr\\*ite Ore to Do\\_ran for 2× Ration Bar.*');
    // The question in the channel too (sixth review).
    expect(log).toEqual(['asked doran at main-complex for 120000ms: Kes\\_trel offers **2× Ferr\\*ite Ore** for your **2× Ration Bar**. Accept?']);
  });

  it('declined or unanswered: nothing moves, the actor is told privately', async () => {
    for (const [answer, reply] of [
      ['no', 'Doran declined the trade.'],
      ['timeout', 'The trade offer expired.'],
      ['unavailable', "They couldn't be asked in the channel — try /trade."],
    ] as const) {
      const { db, run } = setup({ answer });
      expect(await run('trade', { person: 'Doran', offer: 'Ferrite Ore', want: 'Ration Bar' })).toEqual({ ok: false, privateReply: reply });
      expect(held(db, ACTOR, 'ferrite-ore')).toBe(4);
    }
  });

  it("fails without a word about their inventory when they don't hold what was asked for", async () => {
    const { run } = setup({ answer: 'yes' });
    expect(await run('trade', { person: 'Vael', offer: 'Ferrite Ore', want: 'Glow Gland' })).toEqual({ ok: false, privateReply: 'Trade failed: They no longer have what you asked for.' });
  });
});

describe('pay_fine (2026-12-18)', () => {
  it("pays as /payfine does, with /payfine's words; the role and the mod feed through the shared hook; nothing narrated", async () => {
    const { db, log, run } = setup();
    markWanted(db, { userId: ACTOR, crime: 'theft', finable: 1, fine: 100, victimId: 'vael' }, NOW - 1000);
    const out = await run('pay_fine', {}, [], undefined, { fine: 100 });
    expect(out).toEqual({ ok: true, privateReply: paidFineText({ paidVictim: 50, paidSink: 50 }) });
    expect(out.privateReply).toBe('Fine paid. 50 in restitution, 50 to the state. You are no longer wanted.');
    expect(isWanted(db, ACTOR, NOW)).toBe(false);
    expect(getBalance(db, ACTOR)).toBe(20);
    expect(log).toEqual(['kestrel paid a fine (50 restitution, 50 to the state)']);
  });

  it("an unpayable crime or too few credits: the game's reason, and no hook", async () => {
    const { db, log, run } = setup();
    markWanted(db, { userId: ACTOR, crime: 'murder', finable: 0, fine: 0, victimId: null }, NOW - 1000);
    expect(await run('pay_fine', {})).toEqual({ ok: false, privateReply: 'Cannot pay fine: This crime cannot be settled with a fine.' });
    markWanted(db, { userId: ACTOR, crime: 'theft', finable: 1, fine: 500, victimId: null }, NOW - 1000);
    expect(await run('pay_fine', {}, [], undefined, { fine: 500 })).toEqual({ ok: false, privateReply: 'Cannot pay fine: You cannot afford the fine.' });
    expect(log).toEqual([]);
    expect(isWanted(db, ACTOR, NOW)).toBe(true);
  });

  it('only the fine the player was asked about is paid: one changed since, or never asked about, pays nothing (review)', async () => {
    const { db, log, run } = setup();
    markWanted(db, { userId: ACTOR, crime: 'theft', finable: 1, fine: 50, victimId: null }, NOW - 1000);
    const raised = () => markWanted(db, { userId: ACTOR, crime: 'theft', finable: 1, fine: 100, victimId: null }, NOW - 500);
    const refused = { ok: false, privateReply: 'Your fine is now 100 credits, not what you were asked about, so nothing was paid. Try again.' };
    expect(await run('pay_fine', {}, [], raised, { fine: 50 })).toEqual(refused);
    expect(await run('pay_fine', {})).toEqual(refused);
    expect(log).toEqual([]);
    expect(getBalance(db, ACTOR)).toBe(120);
    expect(isWanted(db, ACTOR, NOW)).toBe(true);
  });
});

