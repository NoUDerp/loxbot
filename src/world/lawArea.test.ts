import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { addRoomKey, createRoom } from '../db/repositories/rooms.js';
import { getWanted, lastAccusedAt } from '../db/repositories/wanted.js';
import { setSpawnLocationId } from '../db/repositories/config.js';
import { accuse, apprehend, markWanted } from './law.js';
import { enterRoomPresence } from './roomPresence.js';

// /accuse and /apprehend follow the room (2026-12-20): the rules themselves require the same area.
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'P', place: 'dock', name: 'Dock', now: 0 });
  upsertLocation(db, { id: 'pier', planet: 'P', place: 'pier', name: 'Pier', now: 0 });
  setSpawnLocationId(db, 'pier');
  createPlayer(db, { userId: 'a', characterName: 'A', species: 's', locationId: 'dock', now: 0 });
  createPlayer(db, { userId: 'b', characterName: 'B', species: 's', locationId: 'dock', now: 0 });
  createRoom(db, { threadId: 'den', locationId: 'dock', ownerId: 'a', name: 'Den' });
  createRoom(db, { threadId: 'loft', locationId: 'dock', ownerId: 'b', name: 'Loft' });
  addRoomKey(db, 'den', 'b');
  return db;
}
type W = ReturnType<typeof world>;

const CASES: [string, (db: W) => void, boolean][] = [
  ['both out in the main area', () => {}, true],
  ['both in the same room', (db) => { enterRoomPresence(db, 'a', 'den', 1); enterRoomPresence(db, 'b', 'den', 1); }, true],
  ['a in a room, b in the main area', (db) => { enterRoomPresence(db, 'a', 'den', 1); }, false],
  ['a in the main area, b in a room', (db) => { enterRoomPresence(db, 'b', 'den', 1); }, false],
  ['each in a different room', (db) => { enterRoomPresence(db, 'a', 'den', 1); enterRoomPresence(db, 'b', 'loft', 1); }, false],
];

describe('accuse follows the room', () => {
  for (const [label, arrange, together] of CASES) {
    it(`${label}: ${together ? 'b is now wanted' : 'refused, nothing recorded'}`, () => {
      const db = world();
      arrange(db);
      const r = accuse(db, 'a', 'b', 10);
      if (together) {
        expect(r).toEqual({ ok: true });
        expect(getWanted(db, 'b')).toBeDefined();
        return;
      }
      expect(r).toEqual({ ok: false, reason: 'They are not here.' });
      expect(getWanted(db, 'b')).toBeUndefined();
      expect(lastAccusedAt(db, 'a')).toBeUndefined(); // no cooldown spent
    });
  }
});

describe('apprehend follows the room', () => {
  for (const [label, arrange, together] of CASES) {
    it(`${label}: ${together ? 'b is taken down' : 'refused, b untouched'}`, () => {
      const db = world();
      markWanted(db, { userId: 'b', crime: 'theft', finable: 1, fine: 50, victimId: null }, 0);
      arrange(db);
      const r = apprehend(db, 'a', 'b', 10);
      if (together) {
        expect(r.ok).toBe(true);
        expect(getWanted(db, 'b')).toBeUndefined();
        return;
      }
      expect(r).toEqual({ ok: false, reason: 'They are not here.' });
      expect(getWanted(db, 'b')).toBeDefined();
      expect(getPlayer(db, 'b')).toMatchObject({ state: 'active', current_location_id: 'dock' });
    });
  }
});

it('someone at another place gets the same words: a room is never named', () => {
  const db = world();
  db.prepare("UPDATE players SET current_location_id = 'pier' WHERE user_id = 'b'").run();
  expect(accuse(db, 'a', 'b', 10)).toEqual({ ok: false, reason: 'They are not here.' });
  expect(apprehend(db, 'a', 'b', 10)).toEqual({ ok: false, reason: 'They are not here.' });
});
