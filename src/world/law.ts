// src/world/law.ts
import type { Db, WantedRow } from '../types.js';
import {
  getWanted, upsertWanted, deleteWanted, listExpiredWanted,
  recordAccusation, lastAccusedAt,
} from '../db/repositories/wanted.js';
import { getWantedDurationMs, getWantedFine, getWantedRestitutionPct } from '../db/repositories/config.js';
import { getPlayer, getBalance, addBalance } from '../db/repositories/players.js';
import { killPlayer } from './death.js';
import { sameArea } from './roomPresence.js';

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
  // The same area too (2026-12-20): the same private room, or both out in the main area. The same words as for
  // another place, so a room is never named; before any record, cooldown or kill.
  if (accuser.current_location_id !== target.current_location_id || !sameArea(db, accuserId, targetId)) {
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

export function apprehend(
  db: Db, apprehenderId: string, targetId: string, now: number,
): { ok: boolean; reason?: string; corpseId?: number; fromLocationId?: string; respawnLocationId?: string } {
  if (apprehenderId === targetId) return { ok: false, reason: 'You cannot apprehend yourself.' };
  const apprehender = getPlayer(db, apprehenderId);
  const target = getPlayer(db, targetId);
  if (!apprehender || apprehender.state !== 'active' || !apprehender.current_location_id) {
    return { ok: false, reason: 'You must be present to apprehend someone.' };
  }
  if (!target || target.state !== 'active' || !target.current_location_id) {
    return { ok: false, reason: 'There is no one here by that name.' };
  }
  // The same area too (2026-12-20): the same private room, or both out in the main area. The same words as for
  // another place, so a room is never named; before any record, cooldown or kill.
  if (apprehender.current_location_id !== target.current_location_id || !sameArea(db, apprehenderId, targetId)) {
    return { ok: false, reason: 'They are not here.' };
  }
  if (!isWanted(db, targetId, now)) return { ok: false, reason: 'They are not wanted — that would be murder.' };
  try {
    const result = db.transaction(() => {
      const r = killPlayer(db, targetId, now);
      if (!r.ok) throw new Error(r.reason ?? 'apprehension failed');
      clearWanted(db, targetId);
      return r;
    })();
    return { ok: true, corpseId: result.corpseId, fromLocationId: result.fromLocationId, respawnLocationId: result.respawnLocationId };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
}

/** What the player is told once a fine is paid (/payfine and `/do`). */
export const paidFineText = (r: { paidVictim?: number; paidSink?: number }) =>
  `Fine paid. ${r.paidVictim ? `${r.paidVictim} in restitution, ` : ''}${r.paidSink} to the state. You are no longer wanted.`;

export function payFine(
  db: Db, userId: string, now: number,
): { ok: boolean; reason?: string; paidVictim?: number; paidSink?: number } {
  const w = getWantedStatus(db, userId, now);
  if (!w) return { ok: false, reason: 'You are not wanted.' };
  if (!w.finable) return { ok: false, reason: 'This crime cannot be settled with a fine.' };
  if (getBalance(db, userId) < w.fine) return { ok: false, reason: 'You cannot afford the fine.' };
  const victimCut = w.victim_id ? Math.round((w.fine * getWantedRestitutionPct(db)) / 100) : 0;
  const sinkCut = w.fine - victimCut;
  db.transaction(() => {
    addBalance(db, userId, -w.fine);
    if (w.victim_id && victimCut > 0) addBalance(db, w.victim_id, victimCut);
    clearWanted(db, userId);
  })();
  return { ok: true, paidVictim: victimCut, paidSink: sinkCut };
}
