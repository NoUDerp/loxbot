import { getPrisonCells, getPrisonPlanet, getSpawnLocationId } from '../db/repositories/config.js';
import { getLocation } from '../db/repositories/locations.js';
import { getPlayer, setImprisoned } from '../db/repositories/players.js';
import type { Db, LocationRow } from '../types.js';
import { getReachable } from './graph.js';

export function startingPlacement(db: Db, rng: () => number): { locationId: string; imprisoned: boolean } | null {
  const planet = getPrisonPlanet(db);
  const cells = getPrisonCells(db).filter((id) => getLocation(db, id)?.state === 'active');
  if (planet && cells.length > 0) {
    const cell = cells[Math.floor(rng() * cells.length)];
    return { locationId: cell, imprisoned: true };
  }
  const spawn = getSpawnLocationId(db);
  if (spawn && getLocation(db, spawn)?.state === 'active') {
    return { locationId: spawn, imprisoned: false };
  }
  return null;
}

export function isImprisoned(db: Db, userId: string): boolean {
  return getPlayer(db, userId)?.imprisoned === 1;
}

/** The single release path — GM release now; future earned-release reuses it. */
export function releasePlayer(db: Db, userId: string): void {
  setImprisoned(db, userId, false, null);
}

export function reachableForPlayer(db: Db, userId: string): LocationRow[] {
  const player = getPlayer(db, userId);
  if (!player || !player.current_location_id) return [];
  const reachable = getReachable(db, player.current_location_id);
  if (player.imprisoned !== 1) return reachable;
  const planet = getPrisonPlanet(db);
  return reachable.filter((loc) => loc.planet === planet);
}

export function canBoardTransit(db: Db, userId: string): boolean {
  return !isImprisoned(db, userId);
}
