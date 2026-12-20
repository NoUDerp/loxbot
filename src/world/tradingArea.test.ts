import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { addRoomKey, createRoom } from '../db/repositories/rooms.js';
import { lastStealAt } from '../db/repositories/theftLog.js';
import { getWanted } from '../db/repositories/wanted.js';
import { giveItem } from './inventory.js';
import { enterRoomPresence } from './roomPresence.js';
import { attemptSteal, executeTrade, giveOne, NOT_TOGETHER, sharedLocation, stealItem } from './trading.js';

// /give, /trade and /steal follow the room (2026-12-20): the rule itself requires the same area.
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'P', place: 'dock', name: 'Dock', now: 0 });
  upsertLocation(db, { id: 'pier', planet: 'P', place: 'pier', name: 'Pier', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 0 });
  for (const [id, name] of [['a', 'A'], ['b', 'B']]) {
    createPlayer(db, { userId: id, characterName: name, species: 's', locationId: 'dock', now: 0 });
    giveItem(db, { type: 'player', id }, 'ore', 5, 0);
  }
  createRoom(db, { threadId: 'den', locationId: 'dock', ownerId: 'a', name: 'Den' });
  createRoom(db, { threadId: 'loft', locationId: 'dock', ownerId: 'b', name: 'Loft' });
  addRoomKey(db, 'den', 'b');
  return db;
}
type W = ReturnType<typeof world>;
const ORE = { kind: 'stack', itemId: 'ore', qty: 1 } as const;
const ore = (db: W, id: string) => getStack(db, 'player', id, 'ore')?.quantity ?? 0;

/** Each area arrangement: where a and b are, and whether they're together. */
const CASES: [string, (db: W) => void, boolean][] = [
  ['both out in the main area', () => {}, true],
  ['both in the same room', (db) => { enterRoomPresence(db, 'a', 'den', 1); enterRoomPresence(db, 'b', 'den', 1); }, true],
  ['a in a room, b in the main area', (db) => { enterRoomPresence(db, 'a', 'den', 1); }, false],
  ['a in the main area, b in a room', (db) => { enterRoomPresence(db, 'b', 'den', 1); }, false],
  ['each in a different room', (db) => { enterRoomPresence(db, 'a', 'den', 1); enterRoomPresence(db, 'b', 'loft', 1); }, false],
];

describe('the give, trade and steal rules follow the room', () => {
  for (const [label, arrange, together] of CASES) {
    it(`${label}: ${together ? 'allowed' : 'refused, nothing moves'}`, () => {
      const db = world();
      arrange(db);
      expect(sharedLocation(db, 'a', 'b')).toBe(together ? 'dock' : null);
      const give = giveOne(db, 'a', 'b', ORE, 2);
      const trade = executeTrade(db, 'a', 'b', [ORE], [ORE], 3);
      const lift = stealItem(db, 'a', 'b', ORE, 4);
      if (together) {
        expect([give.ok, trade.ok, lift.ok]).toEqual([true, true, true]);
        return;
      }
      expect(give).toEqual({ ok: false, reason: NOT_TOGETHER });
      expect(trade).toEqual({ ok: false, reason: NOT_TOGETHER });
      expect(lift).toEqual({ ok: false, reason: 'They slipped away before you could.' });
      expect([ore(db, 'a'), ore(db, 'b')]).toEqual([5, 5]);
    });
  }

  it('a steal across areas is refused before anything is recorded: no attempt, no cooldown, not wanted', () => {
    const db = world();
    enterRoomPresence(db, 'a', 'den', 1);
    const caughtEveryTime = () => 0.99;
    expect(attemptSteal(db, 'a', 'b', 5, caughtEveryTime)).toEqual({ outcome: 'rejected', reason: NOT_TOGETHER });
    expect(lastStealAt(db, 'a')).toBeUndefined();
    expect(getWanted(db, 'a')).toBeUndefined();
    // Together again, the same roll is a real attempt: caught, logged, wanted.
    enterRoomPresence(db, 'b', 'den', 6);
    expect(attemptSteal(db, 'a', 'b', 7, caughtEveryTime)).toEqual({ outcome: 'caught' });
    expect(lastStealAt(db, 'a')).toBe(7);
    expect(getWanted(db, 'a')).toBeDefined();
  });

  it('someone at another place gets the same words: a room is never named', () => {
    const db = world();
    db.prepare("UPDATE players SET current_location_id = 'pier' WHERE user_id = 'b'").run();
    expect(giveOne(db, 'a', 'b', ORE, 2)).toEqual({ ok: false, reason: NOT_TOGETHER });
    expect(attemptSteal(db, 'a', 'b', 3, () => 0)).toEqual({ outcome: 'rejected', reason: NOT_TOGETHER });
    expect(NOT_TOGETHER).toBe("They aren't here with you.");
  });
});
