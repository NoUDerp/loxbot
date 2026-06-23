// src/world/law.ts
import type { Db, WantedRow } from '../types.js';
import {
  getWanted, upsertWanted, deleteWanted, listExpiredWanted,
  recordAccusation, lastAccusedAt,
} from '../db/repositories/wanted.js';
import { getWantedDurationMs, getWantedFine } from '../db/repositories/config.js';
import { getPlayer } from '../db/repositories/players.js';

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

export function accuse(db: Db, accuserId: string, targetId: string, now: number): { ok: boolean; reason?: string } {
  if (accuserId === targetId) return { ok: false, reason: 'You cannot accuse yourself.' };
  const accuser = getPlayer(db, accuserId);
  const target = getPlayer(db, targetId);
  if (!accuser || accuser.state !== 'active' || !accuser.current_location_id) {
    return { ok: false, reason: 'You must be present to accuse someone.' };
  }
  if (!target || target.state !== 'active' || !target.current_location_id) {
    return { ok: false, reason: 'There is no one here by that name.' };
  }
  if (accuser.current_location_id !== target.current_location_id) {
    return { ok: false, reason: 'They are not here.' };
  }
  const last = lastAccusedAt(db, accuserId);
  if (last !== undefined && now - last < ACCUSE_COOLDOWN_MS) {
    return { ok: false, reason: 'You have levelled an accusation too recently.' };
  }
  db.transaction(() => {
    recordAccusation(db, accuserId, targetId, now);
    markWanted(db, { userId: targetId, crime: 'accusation', finable: 1, fine: getWantedFine(db), victimId: null }, now);
  })();
  return { ok: true };
}
