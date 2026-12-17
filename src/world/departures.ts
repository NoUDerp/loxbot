/**
 * The departures board (2026-12-17): one message per starport, edited in
 * place, in place of a new "a shuttle is boarding" post every few minutes.
 * Times are Discord timestamps, so they count down (and show in each reader's
 * own time zone) without edits. No Discord in here: src/discord/departuresBoard.ts posts it.
 */
import { getLocation } from '../db/repositories/locations.js';
import { findPassengerRoute, getFlight, listPassengers, removePassenger } from '../db/repositories/flights.js';
import { deleteBooking, getBooking, setBooking } from '../db/repositories/shuttleBookings.js';
import { getRoute, listStarports } from '../db/repositories/transitRoutes.js';
import type { Db, TransitRouteRow } from '../types.js';
import { aboardFlight, boardFlight, boardingFlightForRoute, shuttleRefusal, upcomingDestination } from './transit.js';

const HEADER = '🚀 **Departures**';
const at = (ms: number, style: 'R' | 't') => `<t:${Math.floor(ms / 1000)}:${style}>`;
/**
 * A starport's name, with its planet when another starport shares it (a
 * "starport" channel on every planet; review, 2026-12-17).
 */
export function starportName(db: Db, id: string): string {
  const loc = getLocation(db, id);
  if (!loc) return 'another starport';
  const twin = listStarports(db).some((r) => r.hub_location_id !== id && getLocation(db, r.hub_location_id)?.name === loc.name);
  return twin ? `${loc.name} (${loc.planet.replace(/(^|-)(\w)/g, (_, sep: string, c: string) => (sep ? ' ' : '') + c.toUpperCase())})` : loc.name;
}
const placeName = starportName;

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

/** Where a seat taken now would fly: the shuttle boarding, else the next one; null: nowhere yet. */
export function seatDestination(db: Db, route: TransitRouteRow): string | null {
  return boardingFlightForRoute(db, route.id) ? route.dest_location_id : upcomingDestination(db, route);
}

/** A seat taken or booked: on the shuttle boarding now, or booked ahead on the next. `already`: the player had it. */
export type SeatResult =
  | { ok: true; kind: 'seat'; destId: string; departAt: number; already?: boolean }
  | { ok: true; kind: 'booked'; destId: string; opensAt: number; departAt: number; already?: boolean }
  | { ok: false; reason: string };

/**
 * Take a seat on a starport's shuttle boarding now, or book one ahead on its
 * next: never gives one up (the board's button and `/do` both book through
 * this; 2026-12-17). One seat at a time: a booking, or a seat on a boarding
 * shuttle, at another starport is given up.
 */
export function bookSeat(db: Db, userId: string, routeId: string, now: number): SeatResult {
  const route = getRoute(db, routeId);
  if (!route) return { ok: false, reason: 'This starport no longer runs shuttles.' };
  const boarding = boardingFlightForRoute(db, routeId);
  const destId = seatDestination(db, route);
  const opensAt = route.next_departure_at - route.boarding_window;
  if (boarding && listPassengers(db, routeId).includes(userId)) return { ok: true, kind: 'seat', destId: route.dest_location_id, departAt: boarding.depart_at, already: true };
  const booking = getBooking(db, userId);
  if (aboardFlight(db, userId)) return { ok: false, reason: "You're aboard a shuttle already." };
  // Before "already booked": a booking that won't be seated (wanted or held since) isn't one (review, 2026-12-17).
  const refusal = shuttleRefusal(db, userId, route, now);
  if (refusal) return { ok: false, reason: refusal };
  if (!boarding && destId && booking?.route_id === routeId && booking.dest_location_id === destId) {
    return { ok: true, kind: 'booked', destId, opensAt, departAt: route.next_departure_at, already: true };
  }
  if (!destId) return { ok: false, reason: 'No other starports to fly to yet.' };
  deleteBooking(db, userId);
  const elsewhere = findPassengerRoute(db, userId);
  if (elsewhere && elsewhere !== routeId && boardingFlightForRoute(db, elsewhere)) removePassenger(db, elsewhere, userId);
  if (!boarding) {
    setBooking(db, userId, routeId, destId, now);
    return { ok: true, kind: 'booked', destId, opensAt, departAt: route.next_departure_at };
  }
  const res = boardFlight(db, userId, routeId, now);
  if (!res.ok) return { ok: false, reason: res.reason ?? "You can't board right now." };
  return { ok: true, kind: 'seat', destId, departAt: boarding.depart_at };
}

/** Give up a booking, or a seat on a shuttle still boarding, wherever it is. */
export function cancelSeat(db: Db, userId: string): { ok: boolean; message: string } {
  const seat = findPassengerRoute(db, userId);
  if (seat && boardingFlightForRoute(db, seat)) {
    removePassenger(db, seat, userId);
    deleteBooking(db, userId);
    return { ok: true, message: 'Seat given up.' };
  }
  if (getBooking(db, userId)) {
    deleteBooking(db, userId);
    return { ok: true, message: 'Booking cancelled.' };
  }
  if (aboardFlight(db, userId)) return { ok: false, message: 'The shuttle has left; you\'re aboard it.' };
  return { ok: false, message: 'You have no shuttle seat to give up.' };
}

/** The reply for a seat taken or booked; `cancel` says how to give it up (the button, or `/do`). */
export function seatMessage(db: Db, r: Extract<SeatResult, { ok: true }>, now: number, cancel: string): string {
  const to = `**${placeName(db, r.destId)}**`;
  if (r.kind === 'seat') {
    const departs = r.departAt > now ? at(r.departAt, 'R') : 'any moment now';
    return `${r.already ? 'You already have a seat' : 'Seat booked'} to ${to}, departing ${departs}. ${cancel}`;
  }
  const opens = r.opensAt > now ? at(r.opensAt, 'R') : 'any moment now';
  return `${r.already ? "You're already booked" : 'Seat booked'} on the next shuttle to ${to}: boarding opens ${opens}, departs at ${at(r.departAt, 't')}. Be here when it leaves. ${cancel}`;
}

/**
 * The board's button, at any time: a seat on the shuttle boarding now, or one
 * booked ahead on the next; pressed again, given up.
 */
export function toggleSeat(db: Db, userId: string, routeId: string, now: number): { ok: boolean; message: string } {
  const route = getRoute(db, routeId);
  if (!route) return { ok: false, message: 'This starport no longer runs shuttles.' };
  if (boardingFlightForRoute(db, routeId) && listPassengers(db, routeId).includes(userId)) {
    removePassenger(db, routeId, userId);
    return { ok: true, message: 'Seat given up.' };
  }
  if (getBooking(db, userId)?.route_id === routeId) {
    deleteBooking(db, userId);
    return { ok: true, message: 'Booking cancelled.' };
  }
  const r = bookSeat(db, userId, routeId, now);
  if (!r.ok) return { ok: false, message: r.reason };
  return { ok: true, message: seatMessage(db, r, now, r.kind === 'seat' ? 'Click again to give it up.' : 'Click again to cancel.') };
}
