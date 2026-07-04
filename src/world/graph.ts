import { getVehicleSecondsDefault, getWalkSecondsDefault } from '../db/repositories/config.js';
import { getLocation } from '../db/repositories/locations.js';
import { getRoute, listRoutesFor } from '../db/repositories/routes.js';
import type { Db, LocationRow } from '../types.js';
import { locationBlocks, worstMultiplier } from './weatherEffects.js';

/** Active locations joined to `fromId` by an OPEN edge. Weather is ignored. */
export function getNeighbors(db: Db, fromId: string): LocationRow[] {
  const from = getLocation(db, fromId);
  if (!from || from.state !== 'active') return [];
  const neighbors = new Map<string, LocationRow>();
  for (const route of listRoutesFor(db, fromId)) {
    if (route.state !== 'open') continue;
    const otherId = route.a_id === fromId ? route.b_id : route.a_id;
    const other = getLocation(db, otherId);
    if (other && other.state === 'active') neighbors.set(other.id, other);
  }
  return [...neighbors.values()];
}

/** Active locations reachable in one hop right now (topology minus weather). */
export function getReachable(db: Db, fromId: string): LocationRow[] {
  const from = getLocation(db, fromId);
  if (!from || from.state !== 'active') return [];
  if (locationBlocks(db, fromId)) return [];
  return getNeighbors(db, fromId).filter((loc) => !locationBlocks(db, loc.id));
}

/** Seconds of flat travel delay added per +1.0 of weather multiplier (storm/rain). */
const WEATHER_DELAY_UNIT_SECONDS = 30;

/**
 * Travel time in seconds for a hop by `method` (default 'walk'). Uses the edge's
 * per-method seconds, falling back to the configured default. Adverse weather adds
 * a flat delay on top (0 in clear weather).
 */
export function computeDuration(db: Db, fromId: string, toId: string, method = 'walk'): number {
  const route = getRoute(db, fromId, toId);
  const base =
    method === 'vehicle'
      ? route?.vehicle_seconds ?? getVehicleSecondsDefault(db)
      : route?.walk_seconds ?? route?.duration_override ?? getWalkSecondsDefault(db);
  const weatherDelay = Math.round(
    WEATHER_DELAY_UNIT_SECONDS * Math.max(0, worstMultiplier(db, fromId, toId) - 1),
  );
  return base + weatherDelay;
}
