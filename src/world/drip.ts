import { getDripAmount, getDripCapPerWindow, getDripWindowSeconds } from '../db/repositories/config.js';
import { getDripRow, upsertDrip } from '../db/repositories/drip.js';
import { addBalance } from '../db/repositories/players.js';
import type { Db } from '../types.js';

/** Grant a capped engagement drip. Returns the credited amount (0 if the window cap is reached). */
export function grantDrip(db: Db, userId: string, now: number): number {
  const windowMs = getDripWindowSeconds(db) * 1000;
  const cap = getDripCapPerWindow(db);
  const amount = getDripAmount(db);
  const row = getDripRow(db, userId);
  let { window_start: windowStart, earned } = row;
  if (now - windowStart >= windowMs) { windowStart = now; earned = 0; } // window elapsed → reset
  const grant = Math.max(0, Math.min(amount, cap - earned));
  if (grant > 0) {
    addBalance(db, userId, grant);
    earned += grant;
  }
  upsertDrip(db, userId, windowStart, earned);
  return grant;
}
