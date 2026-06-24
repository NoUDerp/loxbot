import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createRoute, getRoute, setRotation } from '../db/repositories/transitRoutes.js';
import { nextDestination, otherStarports } from './transit.js';
import type { Db, TransitRouteRow } from '../types.js';

function port(id: string): TransitRouteRow {
  return {
    id, hub_location_id: id, dest_location_id: '', vehicle_channel_id: `veh-${id}`,
    flight_duration: 60, departure_interval: 300, boarding_window: 30, next_departure_at: 0,
  };
}

function db(): Db {
  const d = new Database(':memory:');
  applySchema(d);
  createRoute(d, port('a'));
  createRoute(d, port('b'));
  createRoute(d, port('c'));
  return d as unknown as Db;
}

describe('starport rotation', () => {
  it('lists the other starports (sorted)', () => {
    expect(otherStarports(db(), 'a').map((s) => s.id)).toEqual(['b', 'c']);
  });

  it('cycles the destination through the other starports', () => {
    const d = db();
    const a = () => getRoute(d, 'a')!;
    expect(nextDestination(d, a())).toBe('b');   // rotation 0 -> first other
    setRotation(d, 'a', 1);
    expect(nextDestination(d, a())).toBe('c');   // rotation 1 -> second other
    setRotation(d, 'a', 2);
    expect(nextDestination(d, a())).toBe('b');   // wraps
  });

  it('has no destination when it is the only starport', () => {
    const d = new Database(':memory:');
    applySchema(d);
    createRoute(d, port('solo'));
    expect(nextDestination(d as unknown as Db, getRoute(d as unknown as Db, 'solo')!)).toBeNull();
  });
});
