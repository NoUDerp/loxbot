/**
 * Setting off for a place — shared by `/move` and `/do`. Revalidates that the
 * destination is reachable right now (never trust a choice made earlier or by
 * a model), ends any harvest session (its partial haul goes into the pack),
 * then starts the journey.
 */
import type { MovementDeps } from '../types.js';
import { cancelSession } from './mining.js';
import { beginTransit } from './movement.js';
import { reachableForPlayer } from './prison.js';

export interface DepartResult {
  ok: boolean;
  reason?: string;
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
