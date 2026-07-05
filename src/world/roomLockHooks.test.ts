import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { upsertEdge } from '../db/repositories/routes.js';
import { createPlayer } from '../db/repositories/players.js';
import { createRoom, getRoom } from '../db/repositories/rooms.js';
import type { MovementDeps } from '../types.js';
import { beginTransit } from './movement.js';

function makeDeps(db: Database.Database): MovementDeps {
  return {
    db,
    now: () => 0,
    grantView: async () => {},
    revokeView: async () => {},
    dmUser: async () => {},
    announce: async () => {},
    schedule: () => {},
    cancel: () => {},
    refreshPresence: async () => {},
  };
}

describe('room lock hooks', () => {
  it('locks the owner\'s room on leaving and unlocks it on return', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    upsertLocation(db, { id: 'L1', planet: 'P', place: 'l1', name: 'L1', now: 0 });
    upsertLocation(db, { id: 'L2', planet: 'P', place: 'l2', name: 'L2', now: 0 });
    upsertEdge(db, 'L1', 'L2', { methods: 'walk', walkSeconds: 0 });
    createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 's', locationId: 'L1', now: 0 });
    createRoom(db, { threadId: 't1', locationId: 'L1', ownerId: 'u1', name: 'A' });

    const deps = makeDeps(db);

    await beginTransit(deps, 'u1', 'L2');
    expect(getRoom(db, 't1')?.locked).toBe(1);

    await beginTransit(deps, 'u1', 'L1');
    expect(getRoom(db, 't1')?.locked).toBe(0);
  });
});
