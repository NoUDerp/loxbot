import { getPlayer, listActivePlayersAt, setPlayerLocation } from '../db/repositories/players.js';
import { getLocation } from '../db/repositories/locations.js';
import { isWanted } from './law.js';
import { canBoardTransit } from './prison.js';
import {
  addPassenger, clearPassengers, createFlight, deleteFlight, findPassengerRoute,
  getFlight, listPassengers, removePassenger, setFlightMessage, setFlightPhase,
} from '../db/repositories/flights.js';
import {
  getRoute, listStarports, setNextDeparture, setRotation, setRouteDest,
} from '../db/repositories/transitRoutes.js';
import { recordDiscovery } from './discovery.js';
import { cancelSession } from './mining.js';
import { lockOwnerRooms, unlockOwnerRooms } from './rooms.js';
import type { Db, FlightRow, TransitDeps, TransitRouteRow } from '../types.js';

/** The reaction players add to a boarding message to board the shuttle. */
export const BOARDING_EMOJI = '🚀';

/** All starports other than the given one (a shuttle's possible destinations). */
export function otherStarports(db: Db, starportId: string): TransitRouteRow[] {
  return listStarports(db).filter((s) => s.id !== starportId);
}

/** The destination for a starport's next shuttle, by rotation. Null if it's the only starport. */
export function nextDestination(db: Db, starport: TransitRouteRow): string | null {
  const others = otherStarports(db, starport.id);
  if (others.length === 0) return null;
  const idx = ((starport.rotation ?? 0) % others.length + others.length) % others.length;
  return others[idx].id;
}

export function boardingFlightForRoute(db: Db, routeId: string): FlightRow | undefined {
  const flight = getFlight(db, routeId);
  return flight && flight.phase === 'boarding' ? flight : undefined;
}

export function aboardFlight(db: Db, userId: string): { route: TransitRouteRow; flight: FlightRow } | null {
  const routeId = findPassengerRoute(db, userId);
  if (!routeId) return null;
  const flight = getFlight(db, routeId);
  const route = getRoute(db, routeId);
  if (!flight || !route || flight.phase !== 'in_flight') return null;
  return { route, flight };
}

/** Add a player to a starport's currently-boarding shuttle (reaction or fallback). */
export function boardFlight(db: Db, userId: string, routeId: string, now: number): { ok: boolean; reason?: string } {
  const route = getRoute(db, routeId);
  if (!route) return { ok: false, reason: 'No such starport.' };
  if (!boardingFlightForRoute(db, routeId)) {
    return { ok: false, reason: 'No shuttle is boarding here right now.' };
  }
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || player.current_location_id !== route.hub_location_id) {
    return { ok: false, reason: 'You must be at the starport to board.' };
  }
  if (!canBoardTransit(db, userId)) return { ok: false, reason: "You can't board while imprisoned." };
  if (isWanted(db, userId, now)) return { ok: false, reason: "You're wanted — public transit won't take you." };
  if (findPassengerRoute(db, userId)) return { ok: false, reason: 'You are already booked on a flight.' };
  cancelSession(db, userId, now);
  addPassenger(db, routeId, userId);
  return { ok: true };
}

/** Remove a player from a boarding shuttle (e.g. they removed their reaction). */
export function unboardFlight(db: Db, userId: string, routeId: string): void {
  if (boardingFlightForRoute(db, routeId)) removePassenger(db, routeId, userId);
}

async function departFlight(deps: TransitDeps, route: TransitRouteRow, flight: FlightRow): Promise<void> {
  const { db } = deps;
  const boarded = listPassengers(db, route.id).filter(
    (u) => getPlayer(db, u)?.current_location_id === route.hub_location_id,
  );
  for (const u of listPassengers(db, route.id)) {
    if (!boarded.includes(u)) removePassenger(db, route.id, u);
  }
  for (const u of boarded) {
    setPlayerLocation(db, u, null);
    try {
      await deps.revokeView(u, route.hub_location_id);
      lockOwnerRooms(db, u, route.hub_location_id);
      await deps.evictFromRooms?.(u, route.hub_location_id);
      await deps.grantView(u, route.vehicle_channel_id);
    } catch (error) {
      console.error(`transit depart side-effect failed for ${u}:`, error);
    }
  }
  setNextDeparture(db, route.id, flight.depart_at + route.departure_interval);
  if (boarded.length === 0) {
    deleteFlight(db, route.id);
    return;
  }
  setFlightPhase(db, route.id, 'in_flight');
  const dest = getLocation(db, route.dest_location_id)?.name ?? 'another starport';
  try {
    await deps.announce(route.hub_location_id, `The shuttle to ${dest} departs.`);
    await deps.announce(route.vehicle_channel_id, `Departing — arriving in ${Math.round(route.flight_duration / 1000)}s.`);
  } catch (error) {
    console.error(`transit depart announce failed for ${route.id}:`, error);
  }
  await deps.refreshPresence?.(route.hub_location_id);
}

async function arriveFlight(deps: TransitDeps, route: TransitRouteRow): Promise<void> {
  const { db } = deps;
  const passengers = listPassengers(db, route.id);
  for (const u of passengers) {
    setPlayerLocation(db, u, route.dest_location_id);
    // Landing somewhere counts as standing there, as walking in does (the map, and Perception's +1 for a new place).
    recordDiscovery(db, u, route.dest_location_id, deps.now());
    try {
      await deps.grantView(u, route.dest_location_id);
      unlockOwnerRooms(db, u, route.dest_location_id);
      await deps.revokeView(u, route.vehicle_channel_id);
    } catch (error) {
      console.error(`transit arrive side-effect failed for ${u}:`, error);
    }
  }
  if (passengers.length > 0) {
    const names = passengers.map((u) => getPlayer(db, u)?.character_name ?? 'A traveler').join(', ');
    try {
      await deps.announce(route.dest_location_id, `A shuttle arrives, carrying ${names}.`);
    } catch (error) {
      console.error(`transit arrive announce failed for ${route.id}:`, error);
    }
    await deps.refreshPresence?.(route.dest_location_id);
  }
  clearPassengers(db, route.id);
  deleteFlight(db, route.id);
  // Advance the rotation so the next shuttle serves the next starport.
  setRotation(db, route.id, (route.rotation ?? 0) + 1);
}

/** Process one lifecycle step for a single starport. */
async function tickRoute(deps: TransitDeps, route: TransitRouteRow): Promise<void> {
  const now = deps.now();
  const flight = getFlight(deps.db, route.id);
  if (!flight) {
    if (now < route.next_departure_at - route.boarding_window) return;
    const dest = nextDestination(deps.db, route);
    if (!dest) {
      // Nowhere to go yet (only starport). Roll the schedule forward.
      setNextDeparture(deps.db, route.id, route.next_departure_at + route.departure_interval);
      return;
    }
    setRouteDest(deps.db, route.id, dest);
    createFlight(deps.db, {
      route_id: route.id, kind: 'scheduled', phase: 'boarding',
      depart_at: route.next_departure_at, arrive_at: route.next_departure_at + route.flight_duration,
    });
    if (listActivePlayersAt(deps.db, route.hub_location_id).length > 0) {
      const destName = getLocation(deps.db, dest)?.name ?? 'another starport';
      try {
        const messageId = await deps.openBoarding?.(
          route.hub_location_id,
          `${BOARDING_EMOJI} A shuttle to **${destName}** is boarding — react ${BOARDING_EMOJI} to board (remove to cancel).`,
        );
        if (messageId) setFlightMessage(deps.db, route.id, messageId);
      } catch (error) {
        console.error(`transit boarding announce failed for ${route.id}:`, error);
      }
    }
    return;
  }
  if (flight.phase === 'boarding' && now >= flight.depart_at) {
    await departFlight(deps, route, flight);
  } else if (flight.phase === 'in_flight' && now >= flight.arrive_at) {
    await arriveFlight(deps, route);
  }
}

/** One interval step: advance every starport's shuttle lifecycle. */
export async function tickTransit(deps: TransitDeps): Promise<void> {
  for (const route of listStarports(deps.db)) {
    try {
      await tickRoute(deps, route);
    } catch (error) {
      console.error(`transit tick failed for starport ${route.id}:`, error);
    }
  }
}

/** Startup recovery: finish overdue flights and roll schedules into the future. */
export async function reconcileTransit(deps: TransitDeps): Promise<void> {
  const now = deps.now();
  for (const route of listStarports(deps.db)) {
    try {
      const flight = getFlight(deps.db, route.id);
      if (flight) {
        if (flight.phase === 'boarding' && now >= flight.depart_at) {
          await departFlight(deps, route, flight);
        }
        const after = getFlight(deps.db, route.id);
        if (after && after.phase === 'in_flight' && now >= after.arrive_at) {
          await arriveFlight(deps, route);
        }
      }
      let next = getRoute(deps.db, route.id)!.next_departure_at;
      if (!getFlight(deps.db, route.id)) {
        while (next <= now) next += route.departure_interval;
        setNextDeparture(deps.db, route.id, next);
      }
    } catch (error) {
      console.error(`transit reconcile failed for starport ${route.id}:`, error);
    }
  }
}
