import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { DEFAULT_DAILY_BUDGET_USD, SPEND_HOLD_USD, createSpendLedger, formatUsd, parseDailyBudget } from './spend.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

const NOON = Date.parse('2026-12-12T12:00:00Z');
const quiet = () => vi.spyOn(console, 'warn').mockImplementation(() => {});

afterEach(() => vi.restoreAllMocks());

describe('parseDailyBudget', () => {
  it('uses the default for blank, unparseable, negative, hex or infinite values', () => {
    for (const raw of [undefined, '', '   ', 'abc', '-1', 'NaN', 'Infinity', '0x10', '1e3', '${AI_DAILY_BUDGET_USD}']) {
      expect(parseDailyBudget(raw)).toBe(DEFAULT_DAILY_BUDGET_USD);
    }
  });

  it('accepts plain decimals, and 0 as "AI off"', () => {
    expect(parseDailyBudget('2.5')).toBe(2.5);
    expect(parseDailyBudget(' 0.0025 ')).toBe(0.0025);
    expect(parseDailyBudget('.5')).toBe(0.5);
    expect(parseDailyBudget('0')).toBe(0);
  });
});

describe('formatUsd', () => {
  it('shows cents, and more decimals only when needed', () => {
    expect(formatUsd(1)).toBe('$1.00');
    expect(formatUsd(0.0025)).toBe('$0.0025');
    expect(formatUsd(12.5)).toBe('$12.50');
  });
});

describe('createSpendLedger', () => {
  it('books a hold when reserving and swaps it for the reported cost on settle', () => {
    const ledger = createSpendLedger(freshDb(), 1);
    const hold = ledger.tryReserve(NOON)!;
    expect(hold).toEqual({ day: '2026-12-12', usd: SPEND_HOLD_USD });
    expect(ledger.today(NOON)).toMatchObject({ usd: SPEND_HOLD_USD, calls: 1 }); // in flight counts
    ledger.settle(hold, 0.00006, NOON);
    const today = ledger.today(NOON);
    expect(today).toMatchObject({ day: '2026-12-12', calls: 1, budget: 1 });
    expect(today.usd).toBeCloseTo(0.00006, 12);
  });

  it('refuses a call the remaining budget cannot cover, counting holds in flight', () => {
    quiet();
    const ledger = createSpendLedger(freshDb(), 3 * SPEND_HOLD_USD);
    for (let i = 0; i < 3; i += 1) expect(ledger.tryReserve(NOON)).not.toBeNull();
    expect(ledger.tryReserve(NOON)).toBeNull();
    expect(ledger.isExhausted(NOON)).toBe(true);
  });

  it('frees room when a hold settles for less', () => {
    quiet();
    const ledger = createSpendLedger(freshDb(), SPEND_HOLD_USD * 1.5);
    const hold = ledger.tryReserve(NOON)!;
    expect(ledger.tryReserve(NOON)).toBeNull();
    ledger.settle(hold, 0.0001, NOON);
    expect(ledger.tryReserve(NOON)).not.toBeNull();
  });

  it('a budget of 0 allows nothing', () => {
    quiet();
    expect(createSpendLedger(freshDb(), 0).tryReserve(NOON)).toBeNull();
  });

  it('grows the hold to the costliest call seen today, so a pricier model is covered', () => {
    const ledger = createSpendLedger(freshDb(), 1);
    ledger.settle(ledger.tryReserve(NOON)!, 0.015, NOON);
    expect(ledger.tryReserve(NOON)!.usd).toBe(0.015);
  });

  it('never records an unknown or invalid cost as less than the hold', () => {
    const ledger = createSpendLedger(freshDb(), 1);
    for (const bad of [undefined, -0.4, Infinity, NaN]) {
      ledger.settle(ledger.tryReserve(NOON)!, bad, NOON);
    }
    expect(ledger.today(NOON).usd).toBeCloseTo(4 * SPEND_HOLD_USD);
  });

  it('keeps counting a call that never settled (the bot crashed mid-call)', () => {
    const db = freshDb();
    createSpendLedger(db, 1).tryReserve(NOON); // in flight when the process died
    expect(createSpendLedger(db, 1).today(NOON)).toMatchObject({ usd: SPEND_HOLD_USD, calls: 1 });
  });

  it('survives a restart: a new ledger on the same database sees the day so far', () => {
    quiet();
    const db = freshDb();
    const first = createSpendLedger(db, 0.01);
    first.settle(first.tryReserve(NOON)!, 0.009, NOON);
    const afterRestart = createSpendLedger(db, 0.01);
    expect(afterRestart.today(NOON).usd).toBeCloseTo(0.009);
    expect(afterRestart.tryReserve(NOON)).toBeNull();
  });

  it('starts fresh on a new UTC day', () => {
    quiet();
    const ledger = createSpendLedger(freshDb(), 0.01);
    ledger.settle(ledger.tryReserve(NOON)!, 0.009, NOON);
    expect(ledger.tryReserve(NOON)).toBeNull();
    const tomorrow = Date.parse('2026-12-13T00:00:01Z');
    expect(ledger.today(tomorrow)).toMatchObject({ day: '2026-12-13', usd: 0, calls: 0 });
    expect(ledger.tryReserve(tomorrow)).not.toBeNull();
  });

  it('a call straddling midnight leaves its hold on yesterday and never makes today negative', () => {
    const ledger = createSpendLedger(freshDb(), 1);
    const hold = ledger.tryReserve(Date.parse('2026-12-12T23:59:59Z'))!;
    const tomorrow = Date.parse('2026-12-13T00:00:01Z');
    ledger.settle(hold, 0.0001, tomorrow);
    expect(ledger.today(tomorrow).usd).toBe(0);
    const big = ledger.tryReserve(Date.parse('2026-12-13T23:59:59Z'))!;
    ledger.settle(big, big.usd + 0.01, Date.parse('2026-12-14T00:00:01Z'));
    expect(ledger.today(Date.parse('2026-12-14T00:00:01Z')).usd).toBeCloseTo(0.01); // the overrun carries over
  });

  it('treats corrupt JSON as a fresh day, but lets a database error through (fail closed)', () => {
    const db = freshDb();
    db.prepare("INSERT INTO config (key, value) VALUES ('ai_spend', '{not json')").run();
    expect(createSpendLedger(db, 1).today(NOON)).toMatchObject({ usd: 0, calls: 0 });
    const broken = createSpendLedger(db, 1);
    db.close();
    expect(() => broken.tryReserve(NOON)).toThrow();
  });

  it("doesn't call the budget reached while it's only held by a call in flight", () => {
    const warn = quiet();
    const ledger = createSpendLedger(freshDb(), SPEND_HOLD_USD * 1.5);
    const hold = ledger.tryReserve(NOON)!;
    expect(ledger.tryReserve(NOON)).toBeNull(); // refused while the first call is in flight…
    expect(warn).not.toHaveBeenCalled(); // …but that isn't "reached"
    ledger.settle(hold, SPEND_HOLD_USD * 1.4, NOON);
    expect(ledger.tryReserve(NOON)).toBeNull(); // now it's really spent
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('logs the over-budget warning once per day, whichever check sees it first', () => {
    const warn = quiet();
    const ledger = createSpendLedger(freshDb(), 0);
    ledger.isExhausted(NOON);
    ledger.tryReserve(NOON);
    expect(warn).toHaveBeenCalledTimes(1);
    ledger.isExhausted(Date.parse('2026-12-13T09:00:00Z'));
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
