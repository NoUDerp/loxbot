/**
 * The departures board (2026-12-17): one message per starport, edited in
 * place, in place of a new "a shuttle is boarding" post every few minutes.
 * Times are Discord timestamps, so they count down (and show in each reader's
 * own time zone) without edits. No Discord in here: src/discord/departuresBoard.ts posts it.
 */
import { getLocation } from '../db/repositories/locations.js';
import { findPassengerRoute, getFlight, listPassengers, removePassenger } from '../db/repositories/flights.js';
import { deleteBooking, getBooking, setBooking } from '../db/repositories/shuttleBookings.js';
import { getRoute } from '../db/repositories/transitRoutes.js';
import type { Db, TransitRouteRow } from '../types.js';
import { aboardFlight, boardFlight, boardingFlightForRoute, shuttleRefusal, upcomingDestination } from './transit.js';

const HEADER = '🚀 **Departures**';
const at = (ms: number, style: 'R' | 't') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const placeName = (db: Db, id: string) => getLocation(db, id)?.name ?? 'another starport';

/**
 * What a starport's board says now, and whether its booking button is on:
 * always, while there's somewhere to fly (a seat booked ahead goes onto the
 * shuttle when it starts boarding). A time already past reads "any moment now".
 */
export function boardView(db: Db, route: TransitRouteRow, now: number): { content: string; open: boolean } {
  const flight = getFlight(db, route.id);
  if (flight?.phase === 'boarding') {
    const departs = flight.depart_at > now ? at(flight.depart_at, 'R') : 'any moment now';
    // A seat booked ahead is on already, and pressing the button would give it up (review, 2026-12-17).
    return { content: `${HEADER}\nNow boarding: **${placeName(db, route.dest_location_id)}**, departs ${departs}. Book a seat below; a seat booked ahead is yours already.`, open: true };
  }
  const opensAt = route.next_departure_at - route.boarding_window;
  const opens = opensAt > now ? at(opensAt, 'R') : 'any moment now';
  const next = upcomingDestination(db, route);
  if (flight?.phase === 'in_flight') {
    const away = `${HEADER}\nThe shuttle to **${placeName(db, route.dest_location_id)}** is in flight.`;
    return next
      ? { content: `${away} Next shuttle: **${placeName(db, next)}**, boarding opens ${opens}. ${ANY_TIME}`, open: true }
      : { content: `${away} No other starports to fly to after it.`, open: false };
  }
  if (!next) return { content: `${HEADER}\nNo other starports to fly to yet.`, open: false };
  return {
    content: `${HEADER}\nNext shuttle: **${placeName(db, next)}**. Boarding opens ${opens}, departs at ${at(route.next_departure_at, 't')}. ${ANY_TIME}`,
    open: true,
  };
}

const ANY_TIME = 'Book a seat any time.';

/**
 * The board's button, at any time: a seat on the shuttle boarding now, or one
 * booked ahead on the next; pressed again, given up. One seat at a time: a
 * booking (or a seat on a boarding shuttle) at another starport is given up.
 */
export function toggleSeat(db: Db, userId: string, routeId: string, now: number): { ok: boolean; message: string } {
  const route = getRoute(db, routeId);
  if (!route) return { ok: false, message: 'This starport no longer runs shuttles.' };
  const boarding = boardingFlightForRoute(db, routeId);
  if (boarding && listPassengers(db, routeId).includes(userId)) {
    removePassenger(db, routeId, userId);
    return { ok: true, message: 'Seat given up.' };
  }
  if (getBooking(db, userId)?.route_id === routeId) {
    deleteBooking(db, userId);
    return { ok: true, message: 'Booking cancelled.' };
  }
  if (aboardFlight(db, userId)) return { ok: false, message: "You're aboard a shuttle already." };
  const refusal = shuttleRefusal(db, userId, route, now);
  if (refusal) return { ok: false, message: refusal };
  const next = boarding ? route.dest_location_id : upcomingDestination(db, route);
  if (!next) return { ok: false, message: 'No other starports to fly to yet.' };
  // One seat at a time.
  deleteBooking(db, userId);
  const elsewhere = findPassengerRoute(db, userId);
  if (elsewhere && elsewhere !== routeId && boardingFlightForRoute(db, elsewhere)) removePassenger(db, elsewhere, userId);
  if (!boarding) {
    setBooking(db, userId, routeId, next, now);
    const opensAt = route.next_departure_at - route.boarding_window;
    const opens = opensAt > now ? at(opensAt, 'R') : 'any moment now';
    return {
      ok: true,
      message: `Seat booked on the next shuttle to **${placeName(db, next)}**: boarding opens ${opens}, departs at ${at(route.next_departure_at, 't')}. Be here when it leaves. Click again to cancel.`,
    };
  }
  const res = boardFlight(db, userId, routeId, now);
  if (!res.ok) return { ok: false, message: res.reason ?? "You can't board right now." };
  const flight = getFlight(db, routeId)!;
  return { ok: true, message: `Seat booked to **${placeName(db, route.dest_location_id)}**, departing ${at(flight.depart_at, 'R')}. Click again to give it up.` };
}
