import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { createRoute, getRoute } from '../db/repositories/transitRoutes.js';
import { createFlight, listPassengers, setFlightPhase } from '../db/repositories/flights.js';
import { getBooking } from '../db/repositories/shuttleBookings.js';
import { markWanted } from './law.js';
import type { TransitRouteRow } from '../types.js';
import { boardView, toggleSeat } from './departures.js';

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 17, 14, 0);
const s = (ms: number) => Math.floor(ms / 1000);
const port = (id: string, extra: Partial<TransitRouteRow> = {}): TransitRouteRow => ({
  id, hub_location_id: id, dest_location_id: '', vehicle_channel_id: `${id}-veh`,
  flight_duration: MIN, departure_interval: 5 * MIN, boarding_window: MIN, next_departure_at: T0 + 5 * MIN,
  charter_fuel_cost: 0, rotation: 0, ...extra,
});

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'hub', planet: 'retaw', place: 'port', name: 'Retaw Port', now: 0 });
  upsertLocation(db, { id: 'dock', planet: 'vael', place: 'dock', name: 'Vael Dock', now: 0 });
  createRoute(db, port('hub'));
  createRoute(db, port('dock', { next_departure_at: T0 + 99 * MIN }));
  createPlayer(db, { userId: 'u1', characterName: 'Derpy', species: 'human', locationId: 'hub', now: 0 });
  return db;
}
const hub = (db: Database.Database) => getRoute(db, 'hub')!;
function boarding(db: Database.Database) {
  db.prepare("UPDATE transit_routes SET dest_location_id = 'dock' WHERE id = 'hub'").run();
  createFlight(db, { route_id: 'hub', kind: 'scheduled', phase: 'boarding', depart_at: T0 + 5 * MIN, arrive_at: T0 + 6 * MIN });
}

describe('boardView', () => {
  it('waiting: names the next destination, when boarding opens and when it departs; booking is open', () => {
    const db = world();
    expect(boardView(db, hub(db), T0)).toEqual({
      content: `🚀 **Departures**\nNext shuttle: **Vael Dock**. Boarding opens <t:${s(T0 + 4 * MIN)}:R>, departs at <t:${s(T0 + 5 * MIN)}:t>. Book a seat any time.`,
      open: true,
    });
  });

  it('boarding: says so, with the departure countdown; the button is on', () => {
    const db = world();
    boarding(db);
    expect(boardView(db, hub(db), T0)).toEqual({
      content: `🚀 **Departures**\nNow boarding: **Vael Dock**, departs <t:${s(T0 + 5 * MIN)}:R>. Book a seat below; a seat booked ahead is yours already.`,
      open: true,
    });
  });

  it('in flight: names where it went, and the next shuttle (the next in the rotation) and when it boards; booking is open', () => {
    const db = world();
    upsertLocation(db, { id: 'moon', planet: 'moon', place: 'port', name: 'Moon Port', now: 0 });
    createRoute(db, port('moon', { next_departure_at: T0 + 99 * MIN }));
    boarding(db); // rotation 0: dock (others of hub, by id: dock, moon)
    setFlightPhase(db, 'hub', 'in_flight');
    db.prepare('UPDATE transit_routes SET next_departure_at = ? WHERE id = ?').run(T0 + 10 * MIN, 'hub');
    expect(boardView(db, hub(db), T0)).toEqual({
      content: `🚀 **Departures**\nThe shuttle to **Vael Dock** is in flight. Next shuttle: **Moon Port**, boarding opens <t:${s(T0 + 9 * MIN)}:R>. Book a seat any time.`,
      open: true,
    });
  });

  it('a time already past reads "any moment now", not "… ago"', () => {
    const db = world();
    boarding(db);
    expect(boardView(db, hub(db), T0 + 5 * MIN).content).toMatch(/departs any moment now\./);
    setFlightPhase(db, 'hub', 'in_flight');
    expect(boardView(db, hub(db), T0 + 5 * MIN).content).toMatch(/boarding opens any moment now\./);
  });

  it('re-adding the starport mid-flight keeps where the shuttle is going', () => {
    const db = world();
    boarding(db);
    createRoute(db, port('hub', { departure_interval: 30 * MIN }));
    expect(getRoute(db, 'hub')?.dest_location_id).toBe('dock');
    expect(boardView(db, hub(db), T0).content).toMatch(/Now boarding: \*\*Vael Dock\*\*/);
  });

  it('with nowhere to fly, says so (and has no times that would change)', () => {
    const db = world();
    db.prepare("DELETE FROM transit_routes WHERE id = 'dock'").run();
    expect(boardView(db, hub(db), T0)).toEqual({ content: '🚀 **Departures**\nNo other starports to fly to yet.', open: false });
  });
});

describe('toggleSeat', () => {
  it('books a seat, then gives it up', () => {
    const db = world();
    boarding(db);
    expect(toggleSeat(db, 'u1', 'hub', T0)).toEqual({ ok: true, message: `Seat booked to **Vael Dock**, departing <t:${s(T0 + 5 * MIN)}:R>. Click again to give it up.` });
    expect(listPassengers(db, 'hub')).toEqual(['u1']);
    expect(toggleSeat(db, 'u1', 'hub', T0)).toEqual({ ok: true, message: 'Seat given up.' });
    expect(listPassengers(db, 'hub')).toEqual([]);
  });

  it('books ahead any time: the seat moves onto the shuttle when it starts boarding', () => {
    const db = world();
    expect(toggleSeat(db, 'u1', 'hub', T0)).toEqual({
      ok: true,
      message: `Seat booked on the next shuttle to **Vael Dock**: boarding opens <t:${s(T0 + 4 * MIN)}:R>, departs at <t:${s(T0 + 5 * MIN)}:t>. Be here when it leaves. Click again to cancel.`,
    });
    expect(getBooking(db, 'u1')).toMatchObject({ route_id: 'hub', dest_location_id: 'dock' }); // where it was promised to fly
    expect(listPassengers(db, 'hub')).toEqual([]);
    expect(toggleSeat(db, 'u1', 'hub', T0)).toEqual({ ok: true, message: 'Booking cancelled.' });
    expect(getBooking(db, 'u1')).toBeUndefined();
  });

  it('holds one seat at a time: booking at another starport gives up the old booking or seat', () => {
    const db = world();
    expect(toggleSeat(db, 'u1', 'hub', T0).ok).toBe(true);
    setPlayerLocation(db, 'u1', 'dock');
    expect(toggleSeat(db, 'u1', 'dock', T0).ok).toBe(true);
    expect(getBooking(db, 'u1')?.route_id).toBe('dock');
    // A seat on a boarding shuttle left behind is given up too.
    setPlayerLocation(db, 'u1', 'hub');
    boarding(db);
    expect(toggleSeat(db, 'u1', 'hub', T0).ok).toBe(true);
    expect(getBooking(db, 'u1')).toBeUndefined();
    expect(listPassengers(db, 'hub')).toEqual(['u1']);
    setPlayerLocation(db, 'u1', 'dock');
    expect(toggleSeat(db, 'u1', 'dock', T0).ok).toBe(true);
    expect(listPassengers(db, 'hub')).toEqual([]);
  });

  it('refuses with nowhere to fly', () => {
    const db = world();
    db.prepare("DELETE FROM transit_routes WHERE id = 'dock'").run();
    expect(toggleSeat(db, 'u1', 'hub', T0)).toMatchObject({ ok: false, message: expect.stringMatching(/No other starports/) });
  });

  it('refuses away from the starport, and when wanted', () => {
    const db = world();
    expect(toggleSeat(db, 'u1', 'nowhere', T0)).toMatchObject({ ok: false });
    setPlayerLocation(db, 'u1', 'dock');
    expect(toggleSeat(db, 'u1', 'hub', T0)).toMatchObject({ ok: false, message: expect.stringMatching(/at the starport/) });
    boarding(db);
    setPlayerLocation(db, 'u1', 'dock');
    expect(toggleSeat(db, 'u1', 'hub', T0)).toMatchObject({ ok: false, message: expect.stringMatching(/at the starport/) });
    setPlayerLocation(db, 'u1', 'hub');
    markWanted(db, { userId: 'u1', crime: 'theft', finable: 1, fine: 10, victimId: null }, T0);
    expect(toggleSeat(db, 'u1', 'hub', T0)).toMatchObject({ ok: false, message: expect.stringMatching(/wanted/) });
    expect(toggleSeat(db, 'u1', 'nowhere', T0)).toMatchObject({ ok: false });
  });

  it('refuses the imprisoned', () => {
    const db = world();
    boarding(db);
    db.prepare("UPDATE players SET imprisoned = 1 WHERE user_id = 'u1'").run();
    expect(toggleSeat(db, 'u1', 'hub', T0)).toMatchObject({ ok: false, message: expect.stringMatching(/imprisoned/) });
  });

  it('a press after departure does not take the seat back or book again', () => {
    const db = world();
    boarding(db);
    expect(toggleSeat(db, 'u1', 'hub', T0).ok).toBe(true);
    setFlightPhase(db, 'hub', 'in_flight');
    expect(toggleSeat(db, 'u1', 'hub', T0)).toMatchObject({ ok: false });
    expect(listPassengers(db, 'hub')).toEqual(['u1']);
  });
});
