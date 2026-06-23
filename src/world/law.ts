// src/world/law.ts
import type { Db, WantedRow } from '../types.js';
import {
  getWanted, upsertWanted, deleteWanted, listExpiredWanted,
} from '../db/repositories/wanted.js';
import { getWantedDurationMs } from '../db/repositories/config.js';

export const ACCUSE_COOLDOWN_MS = 300_000; // 5 minutes

export function isWanted(db: Db, userId: string, now: number): boolean {
  const w = getWanted(db, userId);
  return !!w && w.wanted_until > now;
}

export function getWantedStatus(db: Db, userId: string, now: number): WantedRow | undefined {
  const w = getWanted(db, userId);
  return w && w.wanted_until > now ? w : undefined;
}

export function markWanted(
  db: Db,
  args: { userId: string; crime: string; finable: 0 | 1; fine: number; victimId: string | null },
  now: number,
): void {
  upsertWanted(db, {
    user_id: args.userId,
    crime: args.crime,
    finable: args.finable,
    fine: args.fine,
    victim_id: args.victimId,
    wanted_until: now + getWantedDurationMs(db),
    since: now,
  });
}

export function clearWanted(db: Db, userId: string): void {
  deleteWanted(db, userId);
}

export function sweepExpiredWanted(db: Db, now: number): string[] {
  const expired = listExpiredWanted(db, now).map((w) => w.user_id);
  for (const id of expired) deleteWanted(db, id);
  return expired;
}
