import { getPlayer } from '../db/repositories/players.js';
import { listInstances } from '../db/repositories/itemInstances.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { getShipSpec } from '../db/repositories/shipSpecs.js';
import { listRoutesFromHub } from '../db/repositories/transitRoutes.js';
import type { Db, TransitRouteRow } from '../types.js';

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
