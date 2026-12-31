import { summarize } from '../lib/changeSummary.js';
import { getPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { getLocation } from '../db/repositories/locations.js';
import { isWanted } from './law.js';
import { canBoardTransit } from './prison.js';
import {
  addPassenger, clearPassengers, createFlight, deleteFlight, findPassengerRoute,
  getFlight, listPassengers, removePassenger, setFlightPhase,
} from '../db/repositories/flights.js';
import {
  getRoute, listStarports, setNextDeparture, setRotation, setRouteDest,
} from '../db/repositories/transitRoutes.js';
import { recordDiscovery } from './discovery.js';
import { clearBookings, listBookings } from '../db/repositories/shuttleBookings.js';
import { cancelSession } from './mining.js';
import { lockOwnerRooms, unlockOwnerRooms } from './rooms.js';
import type { Db, FlightRow, TransitDeps, TransitRouteRow } from '../types.js';
import { plainName } from '../lib/plainName.js';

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

/**
 * The destination of the starport's next shuttle not yet boarding: during a
 * flight, the one after it in the rotation (the rotation moves on when it lands).
 */
export function upcomingDestination(db: Db, starport: TransitRouteRow): string | null {
  if (getFlight(db, starport.id)?.phase !== 'in_flight') return nextDestination(db, starport);
  return nextDestination(db, { ...starport, rotation: (starport.rotation ?? 0) + 1 });
}

/** Why a player can't take a starport's shuttle (book or board), or null if they can. */
export function shuttleRefusal(db: Db, userId: string, route: TransitRouteRow, now: number): string | null {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || player.current_location_id !== route.hub_location_id) {
    return 'You must be at the starport to board.';
  }
  if (!canBoardTransit(db, userId)) return "You can't board while imprisoned.";
  if (isWanted(db, userId, now)) return "You're wanted — public transit won't take you.";
  return null;
}

/** Add a player to a starport's currently-boarding shuttle (the departures board's button). */
export function boardFlight(db: Db, userId: string, routeId: string, now: number): { ok: boolean; reason?: string } {
  const route = getRoute(db, routeId);
  if (!route) return { ok: false, reason: 'No such starport.' };
  if (!boardingFlightForRoute(db, routeId)) {
    return { ok: false, reason: 'No shuttle is boarding here right now.' };
  }
  const refusal = shuttleRefusal(db, userId, route, now);
  if (refusal) return { ok: false, reason: refusal };
  if (findPassengerRoute(db, userId)) return { ok: false, reason: 'You are already booked on a flight.' };
  cancelSession(db, userId, now);
  addPassenger(db, routeId, userId);
  return { ok: true };
}

async function departFlight(deps: TransitDeps, route: TransitRouteRow, flight: FlightRow): Promise<void> {
  const { db } = deps;
  const boarded = listPassengers(db, route.id).filter(
    (u) => getPlayer(db, u)?.current_location_id === route.hub_location_id,
  );
  for (const u of listPassengers(db, route.id)) {
    if (!boarded.includes(u)) removePassenger(db, route.id, u);
  }
  setNextDeparture(db, route.id, flight.depart_at + route.departure_interval);
  if (boarded.length === 0) {
    deleteFlight(db, route.id);
    return;
  }
  // Every change to the game before the first wait on Discord: a press on the board meanwhile finds
  // no shuttle boarding, rather than a seat on one that has gone (review, 2026-12-17).
  setFlightPhase(db, route.id, 'in_flight');
  for (const u of boarded) {
    cancelSession(db, u, deps.now()); // one started after boarding: it ran on after departure (2026-12-21)
    setPlayerLocation(db, u, null);
  }
  for (const u of boarded) {
    try {
      await deps.revokeView(u, route.hub_location_id);
      lockOwnerRooms(db, u, route.hub_location_id);
      await deps.evictFromRooms?.(u, route.hub_location_id);
      await deps.grantView(u, route.vehicle_channel_id);
    } catch (error) {
      console.error(`transit depart side-effect failed for ${u}:`, error);
    }
  }
  const dest = getLocation(db, route.dest_location_id)?.name ?? 'another starport';
  try {
    // Icons on every post that changes something (2026-12-28).
    await deps.announce(route.hub_location_id, `The shuttle to ${plainName(dest)} departs.`, { summary: summarize.shuttleDeparts(dest, boarded.length) });
    await deps.announce(route.vehicle_channel_id, `Departing — arriving in ${Math.round(route.flight_duration / 1000)}s.`, { summary: summarize.shuttleInFlight(dest, route.flight_duration) });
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
    // Landing somewhere counts as standing there, as walking in does (the map).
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
    // Never narrated, so the names are escaped here: none shows as formatting (2026-12-21).
    const names = passengers.map((u) => plainName(getPlayer(db, u)?.character_name ?? 'A traveler')).join(', ');
    const from = getLocation(db, route.hub_location_id)?.name ?? 'another starport';
    try {
      await deps.announce(route.dest_location_id, `A shuttle arrives, carrying ${names}.`, {
        summary: summarize.shuttleArrives(from, passengers.map((u) => getPlayer(db, u)?.character_name ?? 'A traveler')),
      });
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

/**
 * Seats booked ahead go onto the shuttle that just started boarding to `destId`:
 * each still active, free and not wanted. Someone away from the starport keeps
 * the seat until departure, when only those present fly (as for any passenger).
 * A booking for another starport (a GM added or removed one since, so the
 * rotation moved) is dropped rather than flown somewhere the player wasn't
 * told (review, 2026-12-17).
 */
function seatBookings(db: Db, route: TransitRouteRow, destId: string, now: number): void {
  for (const { user_id: userId, dest_location_id: booked } of listBookings(db, route.id)) {
    if (booked !== null && booked !== destId) continue;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !canBoardTransit(db, userId) || isWanted(db, userId, now)) continue;
    if (findPassengerRoute(db, userId)) continue; // aboard something else
    if (player.current_location_id === route.hub_location_id) cancelSession(db, userId, now);
    addPassenger(db, route.id, userId);
  }
  clearBookings(db, route.id);
}

/** Process one lifecycle step for a single starport. */
async function tickRoute(deps: TransitDeps, route: TransitRouteRow): Promise<void> {
  const now = deps.now();
  const flight = getFlight(deps.db, route.id);
  if (!flight) {
    if (now < route.next_departure_at - route.boarding_window) return;
    const dest = nextDestination(deps.db, route);
    if (!dest) {
      // Nowhere to go yet (only starport). Roll the schedule forward; a booking
      // can't be cancelled from a greyed-out board, so it goes (review, 2026-12-17).
      setNextDeparture(deps.db, route.id, route.next_departure_at + route.departure_interval);
      clearBookings(deps.db, route.id);
      return;
    }
    setRouteDest(deps.db, route.id, dest);
    // Boarding opens quietly: the starport's departures board says so (no new post).
    createFlight(deps.db, {
      route_id: route.id, kind: 'scheduled', phase: 'boarding',
      depart_at: route.next_departure_at, arrive_at: route.next_departure_at + route.flight_duration,
    });
    seatBookings(deps.db, route, dest, now);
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
      await deps.refreshBoard?.(route.id);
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
      await deps.refreshBoard?.(route.id, { force: true });
    } catch (error) {
      console.error(`transit reconcile failed for starport ${route.id}:`, error);
    }
  }
}
