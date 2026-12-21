/**
 * Setting off for a place — shared by `/move` and `/do`. Revalidates that the
 * destination is reachable right now (never trust a choice made earlier or by
 * a model), ends any harvest session (its partial haul goes into the pack),
 * then starts the journey.
 */
import { getVehicleFareDefault } from '../db/repositories/config.js';
import { getPlayer } from '../db/repositories/players.js';
import { edgeAllows, getRoute } from '../db/repositories/routes.js';
import type { Db, MovementDeps } from '../types.js';
import { cancelSession } from './mining.js';
import { beginTransit } from './movement.js';
import { reachableForPlayer } from './prison.js';

export interface DepartResult {
  ok: boolean;
  reason?: string;
  /** Refused for want of the fare: `reason` names it, so it's for the player alone. */
  cantPay?: true;
  instant?: boolean;
  arriveAt?: number;
  fare?: number;
  /** How much an ended harvest session put in the pack, if one was running. */
  harvested?: number;
}

export async function departFor(deps: MovementDeps, userId: string, destId: string, method = 'walk'): Promise<DepartResult> {
  const { db } = deps;
  if (!reachableForPlayer(db, userId).some((l) => l.id === destId)) return { ok: false, reason: "You can't travel there." };
  const ended = cancelSession(db, userId, deps.now());
  const result = await beginTransit(deps, userId, destId, method);
  return { ...result, ...(ended && ended.deposited > 0 ? { harvested: ended.deposited } : {}) };
}

/** The vehicle fare from where the player is to a place, or null when no vehicle runs there. */
export function vehicleFare(db: Db, userId: string, destId: string): number | null {
  const from = getPlayer(db, userId)?.current_location_id;
  const edge = from ? getRoute(db, from, destId) : undefined;
  return edgeAllows(edge, 'vehicle') ? (edge?.vehicle_fare ?? getVehicleFareDefault(db)) : null;
}
