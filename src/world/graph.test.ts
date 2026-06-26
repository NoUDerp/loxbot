import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, retireLocation } from '../db/repositories/locations.js';
import { setRouteDuration, setRouteState } from '../db/repositories/routes.js';
import { computeDuration, getReachable } from './graph.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: '1', planet: 'abrogate', place: 'tavern', name: 'abrogate-tavern', now: 1 });
  upsertLocation(db, { id: '2', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 1 });
  upsertLocation(db, { id: '3', planet: 'abrogate', place: 'shop', name: 'abrogate-shop', now: 1 });
  upsertLocation(db, { id: '9', planet: 'kepler', place: 'dock', name: 'kepler-dock', now: 1 });
  return db;
}

describe('getReachable', () => {
  it('connects same-planet active locations by default', () => {
    const db = world();
    expect(getReachable(db, '1').map((l) => l.id).sort()).toEqual(['2', '3']);
  });

  it('excludes cut routes and retired locations', () => {
    const db = world();
    setRouteState(db, '1', '2', 'cut');
    retireLocation(db, '3');
    expect(getReachable(db, '1').map((l) => l.id)).toEqual([]);
  });

  it('includes explicit open cross-planet routes', () => {
    const db = world();
    setRouteState(db, '1', '9', 'open');
    expect(getReachable(db, '1').map((l) => l.id).sort()).toEqual(['2', '3', '9']);
  });

  it('returns nothing from a retired or unknown origin', () => {
    const db = world();
    retireLocation(db, '1');
    expect(getReachable(db, '1')).toEqual([]);
    expect(getReachable(db, 'nope')).toEqual([]);
  });
});

describe('computeDuration', () => {
  it('is instant (0s) for a same-planet hop with no override', () => {
    const db = world();
    expect(computeDuration(db, '1', '2')).toBe(0);
  });

  it('uses the cross-planet default for a different-planet hop', () => {
    const db = world();
    expect(computeDuration(db, '1', '9')).toBe(60); // getTravelSeconds default
  });

  it('uses a route override when present', () => {
    const db = world();
    setRouteDuration(db, '1', '2', 5);
    expect(computeDuration(db, '1', '2')).toBe(5);
  });
});
