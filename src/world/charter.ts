import { getPlayer } from '../db/repositories/players.js';
import { listInstances } from '../db/repositories/itemInstances.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { getShipSpec } from '../db/repositories/shipSpecs.js';
import { getRoute, listStarports } from '../db/repositories/transitRoutes.js';
import { getTransit } from '../db/repositories/transits.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { getFuelItemId } from '../db/repositories/config.js';
import { cargoShips } from './cargo.js';
import { holdOf, takeItem } from './inventory.js';
import { canBoardTransit } from './prison.js';
import { cancelSession, haulOf, type Haul } from './mining.js';
import { startTransit } from './movement.js';
import type { Db, Holder, MovementDeps, TransitRouteRow } from '../types.js';

export interface OwnedShip {
  instanceId: number;
  itemId: string;
  name: string;
  /** "Scout", "Scout #2": as /cargo names them, so one name is one ship everywhere. */
  label: string;
  fuelMultiplier: number;
  speedMultiplier: number;
}

export function ownedShips(db: Db, userId: string): OwnedShip[] {
  const labels = new Map(cargoShips(db, userId).map((s) => [s.instanceId, s.label]));
  const ships: OwnedShip[] = [];
  for (const inst of listInstances(db, 'player', userId)) {
    const def = getItemDef(db, inst.item_id);
    if (!def || def.kind !== 'ship') continue;
    const spec = getShipSpec(db, inst.item_id);
    if (!spec) continue;
    ships.push({ instanceId: inst.instance_id, itemId: inst.item_id, name: def.name, label: labels.get(inst.instance_id) ?? def.name, fuelMultiplier: spec.fuel_multiplier, speedMultiplier: spec.speed_multiplier });
  }
  return ships;
}

/** Starports you can charter to from where you stand (all others, if you're at a starport). */
export function charterableDestinations(db: Db, userId: string): TransitRouteRow[] {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) return [];
  if (!getRoute(db, player.current_location_id)) return []; // not at a starport
  return listStarports(db).filter((s) => s.id !== player.current_location_id);
}

/** Cost from the source starport (the player's current location). */
export function charterCost(source: TransitRouteRow, ship: OwnedShip): { fuel: number; durationMs: number } {
  return {
    fuel: Math.ceil((source.charter_fuel_cost ?? 0) * ship.fuelMultiplier),
    durationMs: Math.round(source.flight_duration * ship.speedMultiplier),
  };
}

/** What a flight can burn: the fuel in that ship's hold, and what they carry (2026-12-21). */
export function charterFuel(db: Db, userId: string, shipInstanceId: number): { inHold: number; carried: number } {
  const fuelItem = getFuelItemId(db);
  const of = (h: Holder) => (fuelItem ? getStack(db, h.type, h.id, fuelItem)?.quantity ?? 0 : 0);
  return { inHold: of(holdOf(shipInstanceId)), carried: of({ type: 'player', id: userId }) };
}

export async function beginCharter(
  deps: MovementDeps,
  userId: string,
  destLocationId: string,
  shipInstanceId: number,
): Promise<{ ok: boolean; reason?: string; arriveAt?: number } & Haul> {
  const { db } = deps;
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    return { ok: false, reason: 'You must be at a starport to charter.' };
  }
  if (!canBoardTransit(db, userId)) return { ok: false, reason: "You can't charter a flight while imprisoned." };
  if (getTransit(db, userId)) return { ok: false, reason: 'You are already traveling.' };

  const source = getRoute(db, player.current_location_id);
  if (!source) return { ok: false, reason: 'You are not at a starport.' };
  const dest = getRoute(db, destLocationId);
  if (!dest || dest.id === source.id) return { ok: false, reason: 'That is not another starport.' };

  const ship = ownedShips(db, userId).find((s) => s.instanceId === shipInstanceId);
  if (!ship) return { ok: false, reason: 'You do not own that ship.' };

  const cost = charterCost(source, ship);
  if (cost.fuel > 0) {
    const fuelItem = getFuelItemId(db);
    if (!fuelItem) return { ok: false, reason: 'Charter fuel is not configured.' };
    const { inHold, carried } = charterFuel(db, userId, ship.instanceId);
    if (inHold + carried < cost.fuel) return { ok: false, reason: `Not enough fuel (need ${cost.fuel}).` };
    const fromHold = Math.min(inHold, cost.fuel);
    db.transaction(() => {
      for (const [holder, qty] of [[holdOf(ship.instanceId), fromHold], [{ type: 'player', id: userId }, cost.fuel - fromHold]] as [Holder, number][]) {
        const taken = qty > 0 ? takeItem(db, holder, fuelItem, qty) : { ok: true };
        if (!taken.ok) throw new Error(`charter fuel: ${taken.reason}`); // counted just above
      }
    })();
  }

  // Nothing can refuse them now: a harvest at the starport ends, as it does for a move or a shuttle. It ran on
  // after take-off (2026-12-21).
  const haul = haulOf(cancelSession(db, userId, deps.now()));
  const arriveAt = await startTransit(deps, userId, player.current_location_id, destLocationId, 'charter', cost.durationMs);
  return { ok: true, arriveAt, ...haul };
}
