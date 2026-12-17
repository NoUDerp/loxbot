/**
 * The departures board (2026-12-17): one message per starport, edited in
 * place, in place of a new "a shuttle is boarding" post every few minutes.
 * Times are Discord timestamps, so they count down (and show in each reader's
 * own time zone) without edits. No Discord in here: src/discord/departuresBoard.ts posts it.
 */
import { getLocation } from '../db/repositories/locations.js';
import { findPassengerRoute, getFlight, removePassenger } from '../db/repositories/flights.js';
import { getRoute } from '../db/repositories/transitRoutes.js';
import type { Db, TransitRouteRow } from '../types.js';
import { boardFlight, boardingFlightForRoute, nextDestination } from './transit.js';

const HEADER = '🚀 **Departures**';
const at = (ms: number, style: 'R' | 't') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const placeName = (db: Db, id: string) => getLocation(db, id)?.name ?? 'another starport';

/** What a starport's board says now, and whether its booking button is on (only while boarding). */
export function boardView(db: Db, route: TransitRouteRow): { content: string; open: boolean } {
  const flight = getFlight(db, route.id);
  if (flight?.phase === 'boarding') {
    return { content: `${HEADER}\nNow boarding: **${placeName(db, route.dest_location_id)}**, departs ${at(flight.depart_at, 'R')}. Book a seat below.`, open: true };
  }
  const opens = at(route.next_departure_at - route.boarding_window, 'R');
  if (flight?.phase === 'in_flight') {
    return { content: `${HEADER}\nThe shuttle to **${placeName(db, route.dest_location_id)}** is in flight. Next boarding opens ${opens}.`, open: false };
  }
  const dest = nextDestination(db, route);
  if (!dest) return { content: `${HEADER}\nNo other starports to fly to yet.`, open: false };
  return {
    content: `${HEADER}\nNext shuttle: **${placeName(db, dest)}**. Boarding opens ${opens}, departs at ${at(route.next_departure_at, 't')}.`,
    open: false,
  };
}

/** The board's button: book a seat on the boarding shuttle, or give a booked one up. */
export function toggleSeat(db: Db, userId: string, routeId: string, now: number): { ok: boolean; message: string } {
  const route = getRoute(db, routeId);
  if (!route) return { ok: false, message: 'This starport no longer runs shuttles.' };
  if (findPassengerRoute(db, userId) === routeId && boardingFlightForRoute(db, routeId)) {
    removePassenger(db, routeId, userId);
    return { ok: true, message: 'Seat given up.' };
  }
  const res = boardFlight(db, userId, routeId, now);
  if (!res.ok) return { ok: false, message: res.reason ?? "You can't board right now." };
  const flight = getFlight(db, routeId)!;
  return { ok: true, message: `Seat booked to **${placeName(db, route.dest_location_id)}**, departing ${at(flight.depart_at, 'R')}. Click again to give it up.` };
}
