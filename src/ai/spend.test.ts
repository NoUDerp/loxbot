import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { DEFAULT_DAILY_BUDGET_USD, SPEND_HOLD_USD, createSpendLedger, parseDailyBudget } from './spend.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

const NOON = Date.parse('2026-12-12T12:00:00Z');

afterEach(() => vi.restoreAllMocks());

describe('parseDailyBudget', () => {
  it('uses the default for blank, unparseable or negative values', () => {
    for (const raw of [undefined, '', '   ', 'abc', '-1', 'NaN', 'Infinity']) {
      expect(parseDailyBudget(raw)).toBe(DEFAULT_DAILY_BUDGET_USD);
    }
  });

  it('accepts real values, and 0 as "AI off"', () => {
    expect(parseDailyBudget('2.5')).toBe(2.5);
    expect(parseDailyBudget('0')).toBe(0);
  });
});

describe('createSpendLedger', () => {
  it('records reported costs and counts calls', () => {
    const ledger = createSpendLedger(freshDb(), 1);
    const hold = ledger.tryReserve(NOON)!;
    ledger.settle(hold, 0.00006, NOON);
    expect(ledger.today(NOON)).toEqual({ day: '2026-12-12', usd: 0.00006, calls: 1, budget: 1 });
  });

  it('refuses a call the remaining budget cannot cover, counting holds in flight', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ledger = createSpendLedger(freshDb(), 3 * SPEND_HOLD_USD);
    expect(ledger.tryReserve(NOON)).not.toBeNull();
    expect(ledger.tryReserve(NOON)).not.toBeNull();
    expect(ledger.tryReserve(NOON)).not.toBeNull();
    expect(ledger.tryReserve(NOON)).toBeNull(); // three holds outstanding fill the budget
    expect(ledger.isExhausted(NOON)).toBe(true);
  });

  it('frees room when a hold settles for less', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ledger = createSpendLedger(freshDb(), SPEND_HOLD_USD * 1.5);
    const hold = ledger.tryReserve(NOON)!;
    expect(ledger.tryReserve(NOON)).toBeNull();
    ledger.settle(hold, 0.0001, NOON);
    expect(ledger.tryReserve(NOON)).not.toBeNull();
  });

  it('a budget of 0 allows nothing', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(createSpendLedger(freshDb(), 0).tryReserve(NOON)).toBeNull();
  });

  it('never records an unknown cost as zero: it charges the larger of the hold and the costliest call today', () => {
    const ledger = createSpendLedger(freshDb(), 1);
    ledger.settle(ledger.tryReserve(NOON)!, undefined, NOON);
    expect(ledger.today(NOON).usd).toBeCloseTo(SPEND_HOLD_USD);
    ledger.settle(ledger.tryReserve(NOON)!, 0.01, NOON);
    ledger.settle(ledger.tryReserve(NOON)!, undefined, NOON);
    expect(ledger.today(NOON).usd).toBeCloseTo(SPEND_HOLD_USD + 0.01 + 0.01);
  });

  it('survives a restart: a new ledger on the same database sees the day so far', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const db = freshDb();
    const first = createSpendLedger(db, 0.01);
    first.settle(first.tryReserve(NOON)!, 0.009, NOON);
    const afterRestart = createSpendLedger(db, 0.01);
    expect(afterRestart.today(NOON).usd).toBeCloseTo(0.009);
    expect(afterRestart.tryReserve(NOON)).toBeNull();
  });

  it('starts fresh on a new UTC day', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ledger = createSpendLedger(freshDb(), 0.01);
    ledger.settle(ledger.tryReserve(NOON)!, 0.009, NOON);
    expect(ledger.tryReserve(NOON)).toBeNull();
    const tomorrow = Date.parse('2026-12-13T00:00:01Z');
    expect(ledger.today(tomorrow)).toMatchObject({ day: '2026-12-13', usd: 0, calls: 0 });
    expect(ledger.tryReserve(tomorrow)).not.toBeNull();
  });

  it('treats a corrupt ledger as a fresh day instead of throwing', () => {
    const db = freshDb();
    db.prepare("INSERT INTO config (key, value) VALUES ('ai_spend', '{not json')").run();
    expect(createSpendLedger(db, 1).today(NOON)).toMatchObject({ usd: 0, calls: 0 });
  });

  it('logs the over-budget warning once per day', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ledger = createSpendLedger(freshDb(), 0);
    ledger.tryReserve(NOON);
    ledger.tryReserve(NOON);
    expect(warn).toHaveBeenCalledTimes(1);
    ledger.tryReserve(Date.parse('2026-12-13T09:00:00Z'));
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
