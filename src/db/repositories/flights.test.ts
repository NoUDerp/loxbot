import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  addPassenger, clearPassengers, createFlight, deleteFlight, findPassengerRoute,
  getFlight, listFlights, listPassengers, removePassenger, setFlightPhase,
} from './flights.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
const flight = { route_id: 'r1', kind: 'scheduled', phase: 'boarding' as const, depart_at: 1000, arrive_at: 1060 };

describe('flights repo', () => {
  it('creates, reads, phases, and deletes a flight', () => {
    const db = freshDb();
    createFlight(db, flight);
    expect(getFlight(db, 'r1')).toMatchObject({ phase: 'boarding', depart_at: 1000 });
    setFlightPhase(db, 'r1', 'in_flight');
    expect(getFlight(db, 'r1')?.phase).toBe('in_flight');
    expect(listFlights(db)).toHaveLength(1);
    deleteFlight(db, 'r1');
    expect(getFlight(db, 'r1')).toBeUndefined();
  });
  it('manages a passenger manifest idempotently', () => {
    const db = freshDb();
    addPassenger(db, 'r1', 'u1');
    addPassenger(db, 'r1', 'u1');
    addPassenger(db, 'r1', 'u2');
    expect(listPassengers(db, 'r1').sort()).toEqual(['u1', 'u2']);
    removePassenger(db, 'r1', 'u1');
    expect(listPassengers(db, 'r1')).toEqual(['u2']);
    clearPassengers(db, 'r1');
    expect(listPassengers(db, 'r1')).toEqual([]);
  });
  it('findPassengerRoute returns the route a user is on, or null', () => {
    const db = freshDb();
    addPassenger(db, 'r1', 'u1');
    expect(findPassengerRoute(db, 'u1')).toBe('r1');
    expect(findPassengerRoute(db, 'nobody')).toBeNull();
  });
});
