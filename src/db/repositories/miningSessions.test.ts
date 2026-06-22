import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  deleteSession, getSession, insertSession, listSessions, listSessionsAtNode, setSessionAccrued,
} from './miningSessions.js';
import type { MiningSessionRow } from '../../types.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
function session(playerId: string, itemId = 'wood', locationId = 'loc1'): MiningSessionRow {
  return { player_id: playerId, location_id: locationId, item_id: itemId, method: 'gather', started_at: 0, ends_at: 600000, accrued: 0 };
}

describe('miningSessions repo', () => {
  it('inserts, reads, updates accrued, deletes', () => {
    const db = freshDb();
    insertSession(db, session('u1'));
    expect(getSession(db, 'u1')).toMatchObject({ item_id: 'wood', accrued: 0 });
    setSessionAccrued(db, 'u1', 12.5);
    expect(getSession(db, 'u1')?.accrued).toBe(12.5);
    deleteSession(db, 'u1');
    expect(getSession(db, 'u1')).toBeUndefined();
  });
  it('lists all sessions and sessions at a node', () => {
    const db = freshDb();
    insertSession(db, session('u1', 'wood'));
    insertSession(db, session('u2', 'wood'));
    insertSession(db, session('u3', 'iron'));
    expect(listSessions(db)).toHaveLength(3);
    expect(listSessionsAtNode(db, 'loc1', 'wood').map((s) => s.player_id).sort()).toEqual(['u1', 'u2']);
  });
});
