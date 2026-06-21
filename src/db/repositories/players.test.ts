import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  createPlayer,
  getPlayer,
  listActivePlayersAt,
  retirePlayer,
  setPlayerLocation,
} from './players.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('players repo', () => {
  it('creates and reads a player', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Loxen', species: 'vulpine', locationId: 'loc1', now: 1 });
    expect(getPlayer(db, 'u1')).toMatchObject({
      character_name: 'Loxen',
      species: 'vulpine',
      current_location_id: 'loc1',
      state: 'active',
    });
  });

  it('moves a player and supports the in-transit null location', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Loxen', species: 'vulpine', locationId: 'loc1', now: 1 });
    setPlayerLocation(db, 'u1', null);
    expect(getPlayer(db, 'u1')?.current_location_id).toBeNull();
    setPlayerLocation(db, 'u1', 'loc2');
    expect(getPlayer(db, 'u1')?.current_location_id).toBe('loc2');
  });

  it('lists only active players at a location', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'A', species: 's', locationId: 'loc1', now: 1 });
    createPlayer(db, { userId: 'u2', characterName: 'B', species: 's', locationId: 'loc1', now: 1 });
    retirePlayer(db, 'u2');
    expect(listActivePlayersAt(db, 'loc1').map((p) => p.user_id)).toEqual(['u1']);
  });

  it('reactivates a retired player on re-create', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Loxen', species: 'vulpine', locationId: 'loc1', now: 1 });
    retirePlayer(db, 'u1');
    expect(getPlayer(db, 'u1')?.state).toBe('retired');
    createPlayer(db, { userId: 'u1', characterName: 'Loxen', species: 'vulpine', locationId: 'loc2', now: 2 });
    const player = getPlayer(db, 'u1');
    expect(player?.state).toBe('active');
    expect(player?.current_location_id).toBe('loc2');
  });
});
