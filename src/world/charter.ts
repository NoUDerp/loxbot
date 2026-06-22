import { getPlayer } from '../db/repositories/players.js';
import { listInstances } from '../db/repositories/itemInstances.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { getShipSpec } from '../db/repositories/shipSpecs.js';
import { getRoute, listRoutesFromHub } from '../db/repositories/transitRoutes.js';
import { getTransit } from '../db/repositories/transits.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { getFuelItemId } from '../db/repositories/config.js';
import { takeItem } from './inventory.js';
import { canBoardTransit } from './prison.js';
import { startTransit } from './movement.js';
import type { Db, MovementDeps, TransitRouteRow } from '../types.js';

export interface OwnedShip {
  instanceId: number;
  itemId: string;
  name: string;
  fuelMultiplier: number;
  speedMultiplier: number;
}

export function ownedShips(db: Db, userId: string): OwnedShip[] {
  const ships: OwnedShip[] = [];
  for (const inst of listInstances(db, 'player', userId)) {
    const def = getItemDef(db, inst.item_id);
    if (!def || def.kind !== 'ship') continue;
    const spec = getShipSpec(db, inst.item_id);
    if (!spec) continue;
    ships.push({ instanceId: inst.instance_id, itemId: inst.item_id, name: def.name, fuelMultiplier: spec.fuel_multiplier, speedMultiplier: spec.speed_multiplier });
  }
  return ships;
}

export function charterableRoutes(db: Db, userId: string): TransitRouteRow[] {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) return [];
  return listRoutesFromHub(db, player.current_location_id);
}

export function charterCost(route: TransitRouteRow, ship: OwnedShip): { fuel: number; durationMs: number } {
  return {
    fuel: Math.ceil((route.charter_fuel_cost ?? 0) * ship.fuelMultiplier),
    durationMs: Math.round(route.flight_duration * ship.speedMultiplier),
  };
}

export async function beginCharter(
  deps: MovementDeps,
  userId: string,
  routeId: string,
  shipInstanceId: number,
): Promise<{ ok: boolean; reason?: string; arriveAt?: number }> {
  const { db } = deps;
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    return { ok: false, reason: 'You must be at a spaceport to charter.' };
  }
  if (!canBoardTransit(db, userId)) return { ok: false, reason: "You can't charter a flight while imprisoned." };
  if (getTransit(db, userId)) return { ok: false, reason: 'You are already traveling.' };

  const route = getRoute(db, routeId);
  if (!route || route.hub_location_id !== player.current_location_id) {
    return { ok: false, reason: 'No such route departs from here.' };
  }
  const ship = ownedShips(db, userId).find((s) => s.instanceId === shipInstanceId);
  if (!ship) return { ok: false, reason: 'You do not own that ship.' };

  const cost = charterCost(route, ship);
  if (cost.fuel > 0) {
    const fuelItem = getFuelItemId(db);
    if (!fuelItem) return { ok: false, reason: 'Charter fuel is not configured.' };
    const held = getStack(db, 'player', userId, fuelItem)?.quantity ?? 0;
    if (held < cost.fuel) return { ok: false, reason: `Not enough fuel (need ${cost.fuel}).` };
    const taken = takeItem(db, { type: 'player', id: userId }, fuelItem, cost.fuel);
    if (!taken.ok) return { ok: false, reason: taken.reason ?? 'Could not consume fuel.' };
  }

  const arriveAt = await startTransit(deps, userId, player.current_location_id, route.dest_location_id, 'charter', cost.durationMs);
  return { ok: true, arriveAt };
}
