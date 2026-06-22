import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, setLocationBiome } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { getNode } from '../db/repositories/resourceNodes.js';
import { getSession } from '../db/repositories/miningSessions.js';
import { availableResources, startSession } from './mining.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'loc1', planet: 'P', place: 'forest', name: 'Loc', now: 0 });
  setLocationBiome(db, 'loc1', 'forest');
  setBiomeResource(db, { biome: 'forest', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
  setBiomeResource(db, { biome: 'forest', item_id: 'flint', method: 'mine', max_amount: 30, regen_rate: 0.5, extraction_rate: 3, session_seconds: 300 });
  createPlayer(db, { userId: 'u1', characterName: 'P', species: 's', locationId: 'loc1', now: 0 });
  return db;
}

describe('availableResources', () => {
  it('returns only resources matching the method at the location biome', () => {
    const db = world();
    expect(availableResources(db, 'loc1', 'gather').map((r) => r.item_id)).toEqual(['wood']);
    expect(availableResources(db, 'loc1', 'mine').map((r) => r.item_id)).toEqual(['flint']);
  });
});

describe('startSession', () => {
  it('starts a session, lazily creating the node at max', () => {
    const db = world();
    const r = startSession(db, 'u1', 'gather', 'wood', 1000);
    expect(r.ok).toBe(true);
    expect(r.endsAt).toBe(1000 + 600 * 1000);
    expect(getSession(db, 'u1')).toMatchObject({ item_id: 'wood', accrued: 0 });
    expect(getNode(db, 'loc1', 'wood')).toMatchObject({ amount: 100, last_update_at: 1000 });
  });
  it('rejects when the method has no resource here', () => {
    const db = world();
    expect(startSession(db, 'u1', 'mine', 'wood', 1000).ok).toBe(false); // wood is gather-only
  });
  it('rejects when already harvesting', () => {
    const db = world();
    startSession(db, 'u1', 'gather', 'wood', 1000);
    expect(startSession(db, 'u1', 'gather', 'wood', 2000).ok).toBe(false);
  });
  it('rejects when in transit (no current location)', () => {
    const db = world();
    setPlayerLocation(db, 'u1', null);
    expect(startSession(db, 'u1', 'gather', 'wood', 1000).ok).toBe(false);
  });
});
