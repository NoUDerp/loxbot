import {
  type TravelMethod,
  getTravelDurations,
} from '../db/repositories/config.js';
import {
  getLocation,
  listActiveLocationsByPlanet,
} from '../db/repositories/locations.js';
import { getRoute, listRoutesFor } from '../db/repositories/routes.js';
import type { Db, LocationRow } from '../types.js';
import { locationBlocks, worstMultiplier } from './weatherEffects.js';

/** Active locations reachable in one hop from `fromId`. */
export function getReachable(db: Db, fromId: string): LocationRow[] {
  const from = getLocation(db, fromId);
  if (!from || from.state !== 'active') return [];
  if (locationBlocks(db, fromId)) return [];

  const reachable = new Map<string, LocationRow>();

  // Same-planet locations are connected unless explicitly cut.
  for (const loc of listActiveLocationsByPlanet(db, from.planet)) {
    if (loc.id === fromId) continue;
    const route = getRoute(db, fromId, loc.id);
    if (!route || route.state !== 'cut') reachable.set(loc.id, loc);
  }

  // Explicit open routes add connections (e.g. cross-planet shortcuts).
  for (const route of listRoutesFor(db, fromId)) {
    if (route.state !== 'open') continue;
    const otherId = route.a_id === fromId ? route.b_id : route.a_id;
    const other = getLocation(db, otherId);
    if (other && other.state === 'active') reachable.set(other.id, other);
  }

  return [...reachable.values()].filter((loc) => !locationBlocks(db, loc.id));
}

/** Travel time in seconds for a hop via `method`, honoring route overrides. */
export function computeDuration(db: Db, fromId: string, toId: string, method: TravelMethod): number {
  const route = getRoute(db, fromId, toId);
  const base = route?.duration_override != null ? route.duration_override : getTravelDurations(db)[method];
  return Math.round(base * worstMultiplier(db, fromId, toId));
}
