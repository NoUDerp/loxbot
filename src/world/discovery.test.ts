import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { setRouteState, upsertEdge } from '../db/repositories/routes.js';
import { listDiscoveries } from '../db/repositories/playerDiscoveries.js';
import { recordDiscovery } from './discovery.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: '1', planet: 'p', place: 'a', name: 'p-a', now: 1 });
  upsertLocation(db, { id: '2', planet: 'p', place: 'b', name: 'p-b', now: 1 });
  upsertLocation(db, { id: '3', planet: 'p', place: 'c', name: 'p-c', now: 1 });
  upsertEdge(db, '1', '2', { methods: 'walk' });
  upsertEdge(db, '1', '3', { methods: 'walk' });
  return db;
}

describe('recordDiscovery', () => {
  it('records the location and its topological neighbors', () => {
    const db = world();
    recordDiscovery(db, 'u1', '1', 100);
    expect(listDiscoveries(db, 'u1').sort()).toEqual(['1', '2', '3']);
  });
  it('does not reveal beyond neighbors (no multi-hop in one call)', () => {
    const db = world();
    // cut 1<->3 so 3 is not a neighbor of 1
    setRouteState(db, '1', '3', 'cut');
    recordDiscovery(db, 'u1', '1', 100);
    expect(listDiscoveries(db, 'u1').sort()).toEqual(['1', '2']);
  });
  it('is idempotent', () => {
    const db = world();
    recordDiscovery(db, 'u1', '1', 100);
    recordDiscovery(db, 'u1', '1', 200);
    expect(listDiscoveries(db, 'u1').sort()).toEqual(['1', '2', '3']);
  });
});
