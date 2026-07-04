import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { upsertEdge, deleteEdge, listAllRoutes, edgeAllows, getRoute, listRoutesFor, setRouteDuration, setRouteState } from './routes.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('routes repo', () => {
  it('stores a route once regardless of endpoint order', () => {
    const db = freshDb();
    setRouteState(db, '2', '1', 'cut');
    expect(getRoute(db, '1', '2')?.state).toBe('cut');
    expect(getRoute(db, '2', '1')?.state).toBe('cut');
  });

  it('updates state and duration on the same canonical row', () => {
    const db = freshDb();
    setRouteState(db, '1', '2', 'open');
    setRouteDuration(db, '2', '1', 45);
    const route = getRoute(db, '1', '2');
    expect(route).toMatchObject({ state: 'open', duration_override: 45 });
  });

  it('setRouteDuration preserves an existing non-default state', () => {
    const db = freshDb();
    setRouteState(db, '1', '2', 'cut');
    setRouteDuration(db, '2', '1', 45);
    const route = getRoute(db, '1', '2');
    expect(route).toMatchObject({ state: 'cut', duration_override: 45 });
  });

  it('lists routes touching a given location', () => {
    const db = freshDb();
    setRouteState(db, '1', '2', 'open');
    setRouteState(db, '3', '1', 'cut');
    setRouteState(db, '4', '5', 'open');
    expect(listRoutesFor(db, '1').length).toBe(2);
  });

  it('has the edge columns with a walk-only default', () => {
    const db = freshDb();
    db.prepare("INSERT INTO routes (a_id, b_id, state) VALUES ('a','b','open')").run();
    const row = db.prepare("SELECT * FROM routes WHERE a_id='a' AND b_id='b'").get() as {
      methods: string; walk_seconds: number | null; vehicle_seconds: number | null; vehicle_fare: number | null;
    };
    expect(row.methods).toBe('walk');
    expect(row.walk_seconds).toBeNull();
    expect(row.vehicle_seconds).toBeNull();
    expect(row.vehicle_fare).toBeNull();
  });
});

describe('edge repository', () => {
  it('upserts, reads, lists, and deletes edges; edgeAllows honors the method set', () => {
    const db = new Database(':memory:');
    applySchema(db);
    upsertEdge(db, 'b', 'a', { methods: 'walk,vehicle', walkSeconds: 90, vehicleSeconds: 12, vehicleFare: 30 });
    const edge = getRoute(db, 'a', 'b');
    expect(edge?.state).toBe('open');
    expect(edge?.methods).toBe('walk,vehicle');
    expect(edge?.walk_seconds).toBe(90);
    expect(edge?.vehicle_seconds).toBe(12);
    expect(edge?.vehicle_fare).toBe(30);
    expect(edgeAllows(edge, 'walk')).toBe(true);
    expect(edgeAllows(edge, 'vehicle')).toBe(true);

    upsertEdge(db, 'a', 'b', { methods: 'walk' });
    expect(edgeAllows(getRoute(db, 'a', 'b'), 'vehicle')).toBe(false);

    expect(listAllRoutes(db)).toHaveLength(1);
    deleteEdge(db, 'a', 'b');
    expect(getRoute(db, 'a', 'b')).toBeUndefined();
    expect(edgeAllows(undefined, 'walk')).toBe(true); // no edge → walk is the implicit default
    expect(edgeAllows(undefined, 'vehicle')).toBe(false);
  });
});
