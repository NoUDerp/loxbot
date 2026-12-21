import { getLocation } from '../db/repositories/locations.js';
import { getPlayer, setPlayerLocation, getBalance, addBalance } from '../db/repositories/players.js';
import { getRoute, edgeAllows } from '../db/repositories/routes.js';
import { getVehicleFareDefault } from '../db/repositories/config.js';
import {
  createTransit,
  deleteTransit,
  getTransit,
  listTransits,
} from '../db/repositories/transits.js';
import type { MovementDeps } from '../types.js';
import { hasDiscovery } from '../db/repositories/playerDiscoveries.js';
import { recordDiscovery } from './discovery.js';
import { grantDrip } from './drip.js';
import { computeDuration, getReachable } from './graph.js';
import { cancelSession, haulOf, type Haul } from './mining.js';
import { lockOwnerRooms, unlockOwnerRooms } from './rooms.js';
import { plainName } from '../lib/plainName.js';
import { summarize } from '../lib/changeSummary.js';

/** Human-readable phrasing for a timed departure ('' for a generic hop). */
/**
 * Arrival and departure lines are written twice (2026-12-21): with names as typed, which the narrator reads, and
 * with them escaped (`plainName`), which is posted when the line isn't narrated, so a name never shows as
 * formatting.
 */
type Shown = (name: string) => string;
const asTyped: Shown = (name) => name;
export const arrivalLine = (who: string, n: Shown = asTyped): string => `*${n(who)} arrives.*`;

function travelPhrase(method: string): string {
  return method === 'charter' ? 'by ship' : '';
}

export async function startTransit(
  deps: MovementDeps,
  userId: string,
  fromId: string | null,
  toId: string,
  method: string,
  durationMs: number,
): Promise<number> {
  const { db } = deps;
  const departAt = deps.now();
  const arriveAt = departAt + durationMs;
  const where = getLocation(db, toId)?.name ?? 'parts unknown';
  // They're gone, and the arrival is set, before the first wait on Discord (2026-12-21, as for a shuttle): until then
  // a second ride could be paid for or a harvest begun, and the list of who is here still had them.
  db.transaction(() => {
    setPlayerLocation(db, userId, null);
    createTransit(db, { user_id: userId, from_id: fromId, to_id: toId, method, depart_at: departAt, arrive_at: arriveAt });
  })();
  deps.schedule(userId, durationMs, () => {
    void completeTransit(deps, userId);
  });
  if (fromId) {
    const who = getPlayer(db, userId)?.character_name ?? 'Someone';
    const phrase = travelPhrase(method);
    const line = (n: Shown = asTyped) => `*${n(who)} departs${phrase ? ' ' + phrase : ''}, heading to ${n(where)}.*`;
    await deps.announce(fromId, line(), { kind: 'departure', keep: [who, where], actorId: userId, plain: line(plainName), summary: summarize.depart(who, where, method === 'charter') });
    await deps.revokeView(userId, fromId);
    lockOwnerRooms(db, userId, fromId);
    await deps.evictFromRooms?.(userId, fromId);
    await deps.refreshPresence?.(fromId);
  }
  return arriveAt;
}

export async function beginTransit(
  deps: MovementDeps,
  userId: string,
  toId: string,
  method = 'walk',
): Promise<{ ok: boolean; reason?: string; cantPay?: true; arriveAt?: number; instant?: boolean; fare?: number } & Haul> {
  const { db } = deps;
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') {
    return { ok: false, reason: 'You have not registered a character yet.' };
  }
  if (getTransit(db, userId)) {
    return { ok: false, reason: 'You are already traveling.' };
  }
  const fromId = player.current_location_id;
  if (!fromId) {
    return { ok: false, reason: 'You are between locations.' };
  }
  const reachable = getReachable(db, fromId).map((l) => l.id);
  if (!reachable.includes(toId)) {
    return { ok: false, reason: 'You cannot reach that place from here.' };
  }

  const edge = getRoute(db, fromId, toId);
  let fare = 0;
  if (method === 'vehicle') {
    if (!edgeAllows(edge, 'vehicle')) {
      return { ok: false, reason: 'That route does not allow vehicles.' };
    }
    fare = edge?.vehicle_fare ?? getVehicleFareDefault(db);
    if (getBalance(db, userId) < fare) {
      return { ok: false, reason: `You cannot afford the fare (${fare}).`, cantPay: true };
    }
  }

  // Nothing can refuse them now, so only here does a harvest end, its partial haul going into the pack: ended
  // before the checks above, it was cut short by a ride they couldn't pay for (2026-12-21).
  const haul = haulOf(cancelSession(db, userId, deps.now()));
  const seconds = computeDuration(db, fromId, toId, method);
  if (fare > 0) addBalance(db, userId, -fare);

  if (seconds <= 0) {
    await arriveInstantly(deps, userId, fromId, toId);
    return { ok: true, arriveAt: deps.now(), instant: true, fare, ...haul };
  }
  const arriveAt = await startTransit(deps, userId, fromId, toId, method, seconds * 1000);
  return { ok: true, arriveAt, instant: false, fare, ...haul };
}

/** Same-planet (or override-0) hop: move immediately — no transit row, DM, or timer. */
async function arriveInstantly(
  deps: MovementDeps,
  userId: string,
  fromId: string,
  toId: string,
): Promise<void> {
  const { db } = deps;
  const who = getPlayer(db, userId)?.character_name ?? 'Someone';
  const where = getLocation(db, toId)?.name ?? 'parts unknown';
  const line = (n: Shown = asTyped) => `*${n(who)} departs for ${n(where)}.*`;
  setPlayerLocation(db, userId, toId); // before the first wait on Discord, as in startTransit
  await deps.announce(fromId, line(), { kind: 'departure', keep: [who, where], actorId: userId, plain: line(plainName), summary: summarize.depart(who, where, false) });
  await deps.revokeView(userId, fromId);
  lockOwnerRooms(db, userId, fromId);
  await deps.evictFromRooms?.(userId, fromId);
  await deps.refreshPresence?.(fromId);
  await announceArrival(deps, userId, toId);
}

/** Reveal `toId` to the player and announce arrival (player location already set). */
async function announceArrival(
  deps: MovementDeps,
  userId: string,
  toId: string,
): Promise<void> {
  const { db } = deps;
  const who = getPlayer(db, userId)?.character_name ?? 'Someone';
  const firstVisit = !hasDiscovery(db, userId, toId);
  try {
    recordDiscovery(db, userId, toId, deps.now());
  } catch (error) {
    console.error('recordDiscovery (arrival) failed:', error);
  }
  if (firstVisit) grantDrip(db, userId, deps.now());
  try {
    await deps.grantView(userId, toId);
  } catch (error) {
    // They're here whether or not Discord shows them the channel: `/move` said it had failed (2026-12-21).
    console.error(`grantView (arrival) failed for ${userId}:`, error);
  }
  unlockOwnerRooms(db, userId, toId);
  await deps.announce(toId, arrivalLine(who), { kind: 'arrival', keep: [who], actorId: userId, plain: arrivalLine(who, plainName), summary: summarize.arrive(who) });
  await deps.refreshPresence?.(toId);
}

export async function completeTransit(
  deps: MovementDeps,
  userId: string,
): Promise<void> {
  const { db } = deps;
  const transit = getTransit(db, userId);
  if (!transit) return;
  db.transaction(() => {
    setPlayerLocation(db, userId, transit.to_id);
    deleteTransit(db, userId);
  })();
  await announceArrival(deps, userId, transit.to_id);
}

/** Rebuild timers from the DB after a restart. */
export async function reconcile(deps: MovementDeps): Promise<void> {
  const now = deps.now();
  for (const transit of listTransits(deps.db)) {
    if (transit.arrive_at <= now) {
      await completeTransit(deps, transit.user_id);
    } else {
      deps.schedule(transit.user_id, transit.arrive_at - now, () => {
        void completeTransit(deps, transit.user_id);
      });
    }
  }
}
