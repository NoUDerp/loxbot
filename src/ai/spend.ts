import { getConfig, setConfig } from '../db/repositories/config.js';
import type { Db } from '../types.js';

/**
 * The bot-wide daily AI budget, in US dollars. Every model call reserves a hold
 * before it's made and settles its real cost after, so no amount of activity —
 * on any server — can spend past the ceiling in a UTC day.
 *
 * Holds are written to the database when reserved, not just kept in memory: a
 * call in flight when the bot crashes stays counted (at the hold), and if the
 * settle write fails the hold stands in for the cost. The ledger fails closed —
 * a database error throws, and the caller skips the call.
 */

export const DEFAULT_DAILY_BUDGET_USD = 1;
/** The smallest hold per call (~30× a measured Haiku narration call). */
export const SPEND_HOLD_USD = 0.002;

/** A plain decimal number of dollars; blank or anything else (negative, hex, garbage) → the default. 0 = AI off. */
export function parseDailyBudget(raw: string | undefined): number {
  if (raw === undefined || !/^\s*(\d+(\.\d*)?|\.\d+)\s*$/.test(raw)) return DEFAULT_DAILY_BUDGET_USD;
  return Number(raw);
}

/** Dollars with at least two decimals, and more when needed ($1.00, $0.0025). */
export function formatUsd(n: number): string {
  for (let d = 2; d < 6; d += 1) {
    if (Math.abs(Number(n.toFixed(d)) - n) < 1e-12) return `$${n.toFixed(d)}`;
  }
  return `$${n.toFixed(6)}`;
}

/** A reservation: the UTC day it was booked against and the amount held. */
export interface Hold { day: string; usd: number }

/** What the completer needs from a budget. */
export interface SpendBudget {
  /** Book room for one call; the hold to settle later, or null if the budget can't cover it. */
  tryReserve(now: number): Hold | null;
  /** Replace a hold with the call's cost; undefined (unknown) leaves the hold as the charge. */
  settle(hold: Hold, cost: number | undefined, now: number): void;
  /**
   * Whether a call made now would be refused. Logs once per UTC day when the
   * budget is actually spent (not while it's only held by calls in flight).
   */
  isExhausted(now: number): boolean;
}

export interface SpendToday {
  day: string;
  /** Settled costs plus holds for calls still in flight. */
  usd: number;
  calls: number;
  budget: number;
}

interface Ledger { day: string; usd: number; calls: number; maxCall: number }

const KEY = 'ai_spend';
const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);
const validCost = (c: number | undefined) => (c !== undefined && Number.isFinite(c) && c >= 0 ? c : undefined);

export function createSpendLedger(db: Db, budgetUsd: number): SpendBudget & { today(now: number): SpendToday } {
  let warnedDay = '';
  // Calls this process has in flight. Only used to keep the warning honest: a
  // budget that's merely held by calls in flight isn't "reached" yet.
  let inFlight = 0;

  function read(now: number): Ledger {
    const day = utcDay(now);
    const raw = getConfig(db, KEY); // a read error throws: fail closed
    let l: Partial<Ledger> | undefined;
    try {
      l = raw ? (JSON.parse(raw) as Partial<Ledger>) : undefined;
    } catch {
      l = undefined; // corrupt JSON: start the day over (the OpenRouter key limit still applies)
    }
    if (l && l.day === day && Number.isFinite(l.usd) && Number.isFinite(l.calls)) {
      return { day, usd: l.usd!, calls: l.calls!, maxCall: Number.isFinite(l.maxCall) ? l.maxCall! : 0 };
    }
    return { day, usd: 0, calls: 0, maxCall: 0 };
  }

  const write = (l: Ledger) => setConfig(db, KEY, JSON.stringify(l));
  // A pricier model shows up as a costlier call; later holds grow to match it.
  const holdFor = (l: Ledger) => Math.max(SPEND_HOLD_USD, l.maxCall);

  function isExhausted(now: number): boolean {
    const l = read(now);
    const exhausted = l.usd + holdFor(l) > budgetUsd;
    if (exhausted && inFlight === 0 && warnedDay !== l.day) {
      warnedDay = l.day;
      console.warn(`AI daily budget of ${formatUsd(budgetUsd)} reached; AI lines are static until 00:00 UTC.`);
    }
    return exhausted;
  }

  return {
    isExhausted,
    tryReserve(now) {
      if (isExhausted(now)) return null;
      const l = read(now);
      const usd = holdFor(l);
      write({ ...l, usd: l.usd + usd, calls: l.calls + 1 });
      inFlight += 1;
      return { day: l.day, usd };
    },
    settle(hold, cost, now) {
      inFlight = Math.max(0, inFlight - 1);
      const charged = validCost(cost) ?? hold.usd;
      const l = read(now);
      // Same day: swap the hold for the cost. A call that straddled midnight left
      // its hold on yesterday; only a cost above the hold carries into today.
      const delta = l.day === hold.day ? charged - hold.usd : Math.max(0, charged - hold.usd);
      write({ ...l, usd: Math.max(0, l.usd + delta), maxCall: Math.max(l.maxCall, charged) });
    },
    today(now) {
      const l = read(now);
      return { day: l.day, usd: l.usd, calls: l.calls, budget: budgetUsd };
    },
  };
}
