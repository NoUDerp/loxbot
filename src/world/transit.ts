import { getPlayer } from '../db/repositories/players.js';
import {
  addPassenger, findPassengerRoute, getFlight,
} from '../db/repositories/flights.js';
import { getRoute, listRoutesFromHub } from '../db/repositories/transitRoutes.js';
import type { Db, FlightRow, TransitRouteRow } from '../types.js';

export function routesFromHub(db: Db, hubId: string): TransitRouteRow[] {
  return listRoutesFromHub(db, hubId);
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

export function boardFlight(db: Db, userId: string, routeId: string): { ok: boolean; reason?: string } {
  const route = getRoute(db, routeId);
  if (!route) return { ok: false, reason: 'No such route.' };
  if (!boardingFlightForRoute(db, routeId)) {
    return { ok: false, reason: 'Boarding is not open for that flight right now.' };
  }
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || player.current_location_id !== route.hub_location_id) {
    return { ok: false, reason: 'You must be at the departure hub to board.' };
  }
  if (findPassengerRoute(db, userId)) {
    return { ok: false, reason: 'You are already booked on a flight.' };
  }
  addPassenger(db, routeId, userId);
  return { ok: true };
}
