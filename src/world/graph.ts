import { getTravelSeconds } from '../db/repositories/config.js';
import {
  getLocation,
  listActiveLocationsByPlanet,
} from '../db/repositories/locations.js';
import { getRoute, listRoutesFor } from '../db/repositories/routes.js';
import type { Db, LocationRow } from '../types.js';
import { locationBlocks, worstMultiplier } from './weatherEffects.js';

/** Active locations adjacent by topology (same-planet not-cut + open routes). Weather is ignored. */
export function getNeighbors(db: Db, fromId: string): LocationRow[] {
  const from = getLocation(db, fromId);
  if (!from || from.state !== 'active') return [];

  const neighbors = new Map<string, LocationRow>();
  for (const loc of listActiveLocationsByPlanet(db, from.planet)) {
    if (loc.id === fromId) continue;
    const route = getRoute(db, fromId, loc.id);
    if (!route || route.state !== 'cut') neighbors.set(loc.id, loc);
  }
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
 * Travel time in seconds for a hop. Same-planet hops are instant (0s base);
 * cross-planet hops use the configured default; a per-route `duration_override`
 * wins over both. Adverse weather adds a flat delay on top (0 in clear weather),
 * so it still slows even an otherwise-instant hop.
 */
export function computeDuration(db: Db, fromId: string, toId: string): number {
  const route = getRoute(db, fromId, toId);
  const from = getLocation(db, fromId);
  const to = getLocation(db, toId);
  const samePlanet = !!from && !!to && from.planet === to.planet;
  const base =
    route?.duration_override != null
      ? route.duration_override
      : samePlanet
        ? 0
        : getTravelSeconds(db);
  const weatherDelay = Math.round(
    WEATHER_DELAY_UNIT_SECONDS * Math.max(0, worstMultiplier(db, fromId, toId) - 1),
  );
  return base + weatherDelay;
}
