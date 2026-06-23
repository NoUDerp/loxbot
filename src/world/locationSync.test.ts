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
  it('registers any channel in a marked category: planet=category, place=channel', () => {
    const d = db();
    const res = syncChannelCreated(d, { id: 'c1', parentId: 'cat1', name: 'the-surface', planetName: 'Kepler Prime', now: 1 });
    expect(res.registered).toBe(true);
    expect(res.planet).toBe('kepler-prime');
    expect(getLocation(d, 'c1')).toMatchObject({ planet: 'kepler-prime', place: 'the-surface', name: 'the-surface' });
  });

  it('registers a single-word channel name (no hyphen needed)', () => {
    const d = db();
    const res = syncChannelCreated(d, { id: 'c2', parentId: 'cat1', name: 'prison', planetName: 'Kepler', now: 1 });
    expect(res.registered).toBe(true);
    expect(getLocation(d, 'c2')).toMatchObject({ planet: 'kepler', place: 'prison' });
  });

  it('ignores channels outside marked categories', () => {
    const d = db();
    expect(syncChannelCreated(d, { id: 'c1', parentId: 'other', name: 'prison', planetName: 'X', now: 1 }).registered).toBe(false);
  });
});

describe('syncChannelDeleted', () => {
  it('retires the location and evacuates players to spawn', () => {
    const d = db();
    upsertLocation(d, { id: 'spawn', planet: 'kepler', place: 'cell', name: 'cell', now: 1 });
    upsertLocation(d, { id: 'c1', planet: 'kepler', place: 'mine', name: 'mine', now: 1 });
    setSpawnLocationId(d, 'spawn');
    createPlayer(d, { userId: 'u1', characterName: 'A', species: 's', locationId: 'c1', now: 1 });
    const res = syncChannelDeleted(d, 'c1');
    expect(getLocation(d, 'c1')?.state).toBe('retired');
    expect(res.evacuated).toEqual(['u1']);
    expect(getPlayer(d, 'u1')?.current_location_id).toBe('spawn');
  });

  it('retires the location and moves players to null when no spawn is configured', () => {
    const d = db();
    upsertLocation(d, { id: 'c1', planet: 'kepler', place: 'mine', name: 'mine', now: 1 });
    createPlayer(d, { userId: 'u1', characterName: 'A', species: 's', locationId: 'c1', now: 1 });
    const res = syncChannelDeleted(d, 'c1');
    expect(getLocation(d, 'c1')?.state).toBe('retired');
    expect(res.evacuated).toEqual(['u1']);
    expect(getPlayer(d, 'u1')?.current_location_id).toBeNull();
  });
});

describe('syncChannelRenamed', () => {
  it('updates place from the new channel name; keeps planet when none given', () => {
    const d = db();
    upsertLocation(d, { id: 'c1', planet: 'kepler', place: 'mine', name: 'mine', now: 1 });
    const res = syncChannelRenamed(d, { id: 'c1', parentId: 'cat1', name: 'quarry' });
    expect(res.ok).toBe(true);
    expect(getLocation(d, 'c1')).toMatchObject({ planet: 'kepler', place: 'quarry' });
  });

  it('re-plans the planet when a new planetName is given (category rename)', () => {
    const d = db();
    upsertLocation(d, { id: 'c1', planet: 'kepler', place: 'mine', name: 'mine', now: 1 });
    const res = syncChannelRenamed(d, { id: 'c1', parentId: 'cat1', name: 'mine', planetName: 'New Kepler' });
    expect(res.ok).toBe(true);
    expect(getLocation(d, 'c1')).toMatchObject({ planet: 'new-kepler', place: 'mine' });
  });
});
