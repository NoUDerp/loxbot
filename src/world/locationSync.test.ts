import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { addWorldCategory, setSpawnLocationId } from '../db/repositories/config.js';
import { getLocation, upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import {
  syncChannelCreated,
  syncChannelDeleted,
  syncChannelRenamed,
} from './locationSync.js';

function db() {
  const d = new Database(':memory:');
  applySchema(d);
  addWorldCategory(d, 'cat1');
  return d;
}

describe('syncChannelCreated', () => {
  it('registers a well-named channel in a world category', () => {
    const d = db();
    const res = syncChannelCreated(d, { id: 'c1', parentId: 'cat1', name: 'abrogate-tavern', now: 1 });
    expect(res.registered).toBe(true);
    expect(getLocation(d, 'c1')).toMatchObject({ planet: 'abrogate', place: 'tavern' });
  });

  it('ignores channels outside world categories', () => {
    const d = db();
    expect(syncChannelCreated(d, { id: 'c1', parentId: 'other', name: 'abrogate-tavern', now: 1 }).registered).toBe(false);
  });

  it('reports malformed names without registering', () => {
    const d = db();
    const res = syncChannelCreated(d, { id: 'c1', parentId: 'cat1', name: 'lobby', now: 1 });
    expect(res.registered).toBe(false);
    expect(res.reason).toMatch(/name/i);
  });
});

describe('syncChannelDeleted', () => {
  it('retires the location and evacuates players to spawn', () => {
    const d = db();
    upsertLocation(d, { id: 'spawn', planet: 'abrogate', place: 'cell', name: 'abrogate-cell', now: 1 });
    upsertLocation(d, { id: 'c1', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 1 });
    setSpawnLocationId(d, 'spawn');
    createPlayer(d, { userId: 'u1', characterName: 'A', species: 's', locationId: 'c1', now: 1 });
    const res = syncChannelDeleted(d, 'c1');
    expect(getLocation(d, 'c1')?.state).toBe('retired');
    expect(res.evacuated).toEqual(['u1']);
    expect(getPlayer(d, 'u1')?.current_location_id).toBe('spawn');
  });

  it('retires the location and moves players to null when no spawn is configured', () => {
    const d = db();
    upsertLocation(d, { id: 'c1', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 1 });
    createPlayer(d, { userId: 'u1', characterName: 'A', species: 's', locationId: 'c1', now: 1 });
    const res = syncChannelDeleted(d, 'c1');
    expect(getLocation(d, 'c1')?.state).toBe('retired');
    expect(res.evacuated).toEqual(['u1']);
    expect(getPlayer(d, 'u1')?.current_location_id).toBeNull();
  });
});

describe('syncChannelRenamed', () => {
  it('updates an existing location name', () => {
    const d = db();
    upsertLocation(d, { id: 'c1', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 1 });
    const res = syncChannelRenamed(d, { id: 'c1', parentId: 'cat1', name: 'abrogate-quarry' });
    expect(res.ok).toBe(true);
    expect(getLocation(d, 'c1')?.place).toBe('quarry');
  });
});
