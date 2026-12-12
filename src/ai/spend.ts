import { getConfig, setConfig } from '../db/repositories/config.js';
import type { Db } from '../types.js';

/**
 * The bot-wide daily AI budget, in US dollars. Every model call reserves a hold
 * before it's made and settles its real cost after, so no amount of activity —
 * on any server — can spend past the ceiling in a UTC day.
 */

export const DEFAULT_DAILY_BUDGET_USD = 1;
/** Reserved per call while it's in flight (~30× a measured Haiku narration call). */
export const SPEND_HOLD_USD = 0.002;

/** Blank, unparseable or negative → the default; 0 is a real value (AI off). */
export function parseDailyBudget(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_DAILY_BUDGET_USD;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_DAILY_BUDGET_USD;
}

/** What the completer needs from a budget. */
export interface SpendBudget {
  /** Reserve room for one call; the hold to settle later, or null if the budget can't cover it. */
  tryReserve(now: number): number | null;
  /** Release a hold and record the call's cost; undefined = unknown, charged an estimate. */
  settle(hold: number, cost: number | undefined, now: number): void;
  isExhausted(now: number): boolean;
}

export interface SpendToday {
  day: string;
  usd: number;
  calls: number;
  budget: number;
}

interface Ledger { day: string; usd: number; calls: number; maxCall: number }

const KEY = 'ai_spend';
const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

export function createSpendLedger(db: Db, budgetUsd: number): SpendBudget & { today(now: number): SpendToday } {
  let reserved = 0;
  let warnedDay = '';

  function read(now: number): Ledger {
    const day = utcDay(now);
    try {
      const raw = getConfig(db, KEY);
      const l = raw ? (JSON.parse(raw) as Partial<Ledger>) : undefined;
      if (l && l.day === day && Number.isFinite(l.usd) && Number.isFinite(l.calls)) {
        return { day, usd: l.usd!, calls: l.calls!, maxCall: Number.isFinite(l.maxCall) ? l.maxCall! : 0 };
      }
    } catch {
      // A corrupt ledger starts the day over; the OpenRouter key limit still applies.
    }
    return { day, usd: 0, calls: 0, maxCall: 0 };
  }

  function wouldExceed(now: number): boolean {
    return read(now).usd + reserved + SPEND_HOLD_USD > budgetUsd;
  }

  return {
    tryReserve(now) {
      if (wouldExceed(now)) {
        const day = utcDay(now);
        if (warnedDay !== day) {
          warnedDay = day;
          console.warn(`AI daily budget of $${budgetUsd.toFixed(2)} reached; AI lines are static until 00:00 UTC.`);
        }
        return null;
      }
      reserved += SPEND_HOLD_USD;
      return SPEND_HOLD_USD;
    },
    settle(hold, cost, now) {
      reserved = Math.max(0, reserved - hold);
      const l = read(now);
      const charged = cost ?? Math.max(hold, l.maxCall);
      setConfig(db, KEY, JSON.stringify({
        day: l.day,
        usd: l.usd + charged,
        calls: l.calls + 1,
        maxCall: Math.max(l.maxCall, charged),
      }));
    },
    isExhausted: wouldExceed,
    today(now) {
      const l = read(now);
      return { day: l.day, usd: l.usd, calls: l.calls, budget: budgetUsd };
    },
  };
}
