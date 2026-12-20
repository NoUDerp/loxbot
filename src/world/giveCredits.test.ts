import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { addBalance, createPlayer, getBalance, retirePlayer } from '../db/repositories/players.js';
import { addRoomKey, createRoom } from '../db/repositories/rooms.js';
import { enterRoomPresence } from './roomPresence.js';
import { giveCredits, NOT_TOGETHER } from './trading.js';

// Giving credits (2026-12-20): one rule for /give and /do. The same place and area, a whole amount
// they have, never clamped, and both balances change together.
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'P', place: 'dock', name: 'Dock', now: 0 });
  upsertLocation(db, { id: 'pier', planet: 'P', place: 'pier', name: 'Pier', now: 0 });
  for (const [id, name] of [['a', 'A'], ['b', 'B']]) createPlayer(db, { userId: id, characterName: name, species: 's', locationId: 'dock', now: 0 });
  addBalance(db, 'a', 100);
  addBalance(db, 'b', 10);
  createRoom(db, { threadId: 'den', locationId: 'dock', ownerId: 'a', name: 'Den' });
  addRoomKey(db, 'den', 'b');
  return db;
}
const both = (db: ReturnType<typeof world>) => [getBalance(db, 'a'), getBalance(db, 'b')];

describe('giveCredits', () => {
  it('moves the amount from one to the other', () => {
    const db = world();
    expect(giveCredits(db, 'a', 'b', 40, 5)).toEqual({ ok: true });
    expect(both(db)).toEqual([60, 50]);
  });

  it('gives everything they have, but never more, and never clamps', () => {
    const db = world();
    expect(giveCredits(db, 'a', 'b', 101, 5)).toEqual({ ok: false, reason: 'You only have 100 credits.' });
    expect(both(db)).toEqual([100, 10]);
    expect(giveCredits(db, 'a', 'b', 100, 5)).toEqual({ ok: true });
    expect(both(db)).toEqual([0, 110]);
    expect(giveCredits(db, 'a', 'b', 1, 5)).toEqual({ ok: false, reason: 'You have no credits.' });
  });

  it('a whole amount of at least 1', () => {
    const db = world();
    for (const n of [0, -5, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(giveCredits(db, 'a', 'b', n, 5)).toEqual({ ok: false, reason: 'Give a whole number of credits, at least 1.' });
    }
    expect(both(db)).toEqual([100, 10]);
  });

  it('not yourself', () => {
    const db = world();
    expect(giveCredits(db, 'a', 'a', 5, 5)).toEqual({ ok: false, reason: "You can't give credits to yourself." });
    expect(both(db)).toEqual([100, 10]);
  });

  it('only someone here with you: the same place and area, with a character', () => {
    const cases: [string, (db: ReturnType<typeof world>) => void, boolean][] = [
      ['both in the same room', (db) => { enterRoomPresence(db, 'a', 'den', 1); enterRoomPresence(db, 'b', 'den', 1); }, true],
      ['a in the room, b outside', (db) => { enterRoomPresence(db, 'a', 'den', 1); }, false],
      ['b in the room, a outside', (db) => { enterRoomPresence(db, 'b', 'den', 1); }, false],
      ['another place', (db) => { db.prepare("UPDATE players SET current_location_id = 'pier' WHERE user_id = 'b'").run(); }, false],
      ['b retired', (db) => { retirePlayer(db, 'b'); }, false],
    ];
    for (const [name, arrange, ok] of cases) {
      const db = world();
      arrange(db);
      const r = giveCredits(db, 'a', 'b', 5, 5);
      expect(r, name).toEqual(ok ? { ok: true } : { ok: false, reason: NOT_TOGETHER });
      expect(both(db), name).toEqual(ok ? [95, 15] : [100, 10]);
    }
    const db = world();
    expect(giveCredits(db, 'a', 'nobody', 5, 5)).toEqual({ ok: false, reason: NOT_TOGETHER });
    expect(getBalance(db, 'a')).toBe(100);
  });

  it('a gift is not earnings: the drip window is untouched', () => {
    const db = world();
    giveCredits(db, 'a', 'b', 5, 5);
    expect(db.prepare('SELECT COUNT(*) AS n FROM player_drip').get()).toEqual({ n: 0 });
  });
});
