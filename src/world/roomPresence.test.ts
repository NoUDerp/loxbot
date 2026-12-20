import { describe, expect, it } from 'vitest';
import { addRoomKey, createRoom, deleteRoom, removeRoomKey } from '../db/repositories/rooms.js';
import { createPlayer, retirePlayer, setPlayerLocation } from '../db/repositories/players.js';
import { ACTOR, NOW, buildWorld } from '../ai/doEval/world.js';
import { lockOwnerRooms, unlockOwnerRooms } from './rooms.js';
import { areaChannel, currentRoom, enterRoomPresence, leaveRoomPresence, noteWhereActed, sameArea } from './roomPresence.js';

/** Kestrel owns The Den at Main Complex; Vael holds a key; Doran doesn't. */
function setup() {
  const db = buildWorld();
  createRoom(db, { threadId: 't-den', locationId: 'main-complex', ownerId: ACTOR, name: 'The Den' });
  addRoomKey(db, 't-den', 'vael');
  return db;
}

describe('which room a character is in (2026-12-20)', () => {
  it('in once entered; out when left; the area channel is the room\'s thread, else the place\'s', () => {
    const db = setup();
    expect(currentRoom(db, ACTOR)).toBeNull();
    expect(areaChannel(db, ACTOR)).toBe('main-complex');
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    expect(currentRoom(db, ACTOR)?.thread_id).toBe('t-den');
    expect(areaChannel(db, ACTOR)).toBe('t-den');
    leaveRoomPresence(db, ACTOR);
    expect(currentRoom(db, ACTOR)).toBeNull();
  });

  it('counts only while allowed in: a disbanded room, a lost key, a locked room or another place puts them back outside, for good (review)', () => {
    const db = setup();
    enterRoomPresence(db, 'vael', 't-den', NOW);
    expect(currentRoom(db, 'vael')?.thread_id).toBe('t-den');
    removeRoomKey(db, 't-den', 'vael');
    expect(currentRoom(db, 'vael')).toBeNull();
    // A key given back doesn't put her back in: she enters, or acts in the thread, again.
    addRoomKey(db, 't-den', 'vael');
    expect(currentRoom(db, 'vael')).toBeNull();
    enterRoomPresence(db, 'vael', 't-den', NOW);
    lockOwnerRooms(db, ACTOR, 'main-complex');
    expect(currentRoom(db, 'vael')).toBeNull();
    unlockOwnerRooms(db, ACTOR, 'main-complex'); // the owner is back: idle guests don't drift back in
    expect(currentRoom(db, 'vael')).toBeNull();
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    expect(currentRoom(db, ACTOR)?.thread_id).toBe('t-den'); // the owner, locked or not
    deleteRoom(db, 't-den');
    expect(currentRoom(db, ACTOR)).toBeNull();
    expect(areaChannel(db, ACTOR)).toBe('main-complex');
  });

  it('any change of place clears it, so coming back is in the main area; so does starting over', () => {
    const db = setup();
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    setPlayerLocation(db, ACTOR, 'refinery');
    setPlayerLocation(db, ACTOR, 'main-complex');
    expect(currentRoom(db, ACTOR)).toBeNull();
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    createPlayer(db, { userId: ACTOR, characterName: 'Kestrel', species: 'human', locationId: 'main-complex', now: NOW });
    expect(currentRoom(db, ACTOR)).toBeNull();
  });

  it('where you last acted: the room\'s thread puts you in, the place\'s channel takes you out, anywhere else changes nothing', () => {
    const db = setup();
    noteWhereActed(db, 'vael', 't-den', NOW);
    expect(currentRoom(db, 'vael')?.thread_id).toBe('t-den');
    noteWhereActed(db, 'vael', 'some-bot-channel', NOW);
    expect(currentRoom(db, 'vael')?.thread_id).toBe('t-den');
    noteWhereActed(db, 'vael', 'main-complex', NOW);
    expect(currentRoom(db, 'vael')).toBeNull();
    // No key, another place's room, or not a room at all: nothing.
    noteWhereActed(db, 'doran', 't-den', NOW);
    expect(currentRoom(db, 'doran')).toBeNull();
    createRoom(db, { threadId: 't-far', locationId: 'refinery', ownerId: 'vael', name: 'Far' });
    noteWhereActed(db, 'vael', 't-far', NOW);
    expect(currentRoom(db, 'vael')).toBeNull();
    noteWhereActed(db, 'nobody', 't-den', NOW);
    expect(currentRoom(db, 'nobody')).toBeNull();
  });

  it('same area: both in the same room, or both in the main area of the same place', () => {
    const db = setup();
    expect(sameArea(db, ACTOR, 'vael')).toBe(true);
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    expect(sameArea(db, ACTOR, 'vael')).toBe(false);
    expect(sameArea(db, 'vael', 'doran')).toBe(true);
    enterRoomPresence(db, 'vael', 't-den', NOW);
    expect(sameArea(db, ACTOR, 'vael')).toBe(true);
    setPlayerLocation(db, 'doran', 'refinery');
    expect(sameArea(db, 'doran', 'vael')).toBe(false);
  });
});

describe('nothing kept once it means nothing (2026-12-20)', () => {
  const rows = (db: ReturnType<typeof setup>) => (db.prepare('SELECT user_id FROM room_presence ORDER BY user_id').all() as { user_id: string }[]).map((r) => r.user_id);

  it('a disbanded room takes its presence with it', () => {
    const db = setup();
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    enterRoomPresence(db, 'vael', 't-den', NOW);
    deleteRoom(db, 't-den');
    expect(rows(db)).toEqual([]);
  });

  it('a member who leaves the server (retired) is in no room', () => {
    const db = setup();
    enterRoomPresence(db, 'vael', 't-den', NOW);
    retirePlayer(db, 'vael');
    expect(rows(db)).toEqual([]);
  });
});

describe('starting over (2026-12-20)', () => {
  it('the new character is in no room, and nobody is in the old character\'s rooms', async () => {
    const { startOver } = await import('./startOver.js');
    const { addSpecies } = await import('../db/repositories/species.js');
    const db = setup();
    addSpecies(db, 'human');
    const { setSpawnLocationId } = await import('../db/repositories/config.js');
    setSpawnLocationId(db, 'main-complex');
    db.prepare("UPDATE players SET created_at = 0 WHERE user_id = ?").run(ACTOR);
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    enterRoomPresence(db, 'vael', 't-den', NOW);
    const res = startOver(db, { userId: ACTOR, name: 'Mira', species: 'human', now: NOW + 30 * 24 * 3600_000, profile: {} }, () => 0);
    expect(res.ok, JSON.stringify(res)).toBe(true);
    expect(db.prepare('SELECT COUNT(*) AS n FROM room_presence').get()).toEqual({ n: 0 });
  });
});

describe('a record that no longer counts is dropped (review, 2026-12-20)', () => {
  const count = (db: ReturnType<typeof setup>) => (db.prepare('SELECT COUNT(*) AS n FROM room_presence').get() as { n: number }).n;
  it('when a key is taken back, the room locks, or a read finds it no longer counts', () => {
    const db = setup();
    enterRoomPresence(db, 'vael', 't-den', NOW);
    removeRoomKey(db, 't-den', 'vael');
    expect(count(db)).toBe(0);
    addRoomKey(db, 't-den', 'vael');
    enterRoomPresence(db, 'vael', 't-den', NOW);
    enterRoomPresence(db, ACTOR, 't-den', NOW);
    lockOwnerRooms(db, ACTOR, 'main-complex');
    expect(db.prepare('SELECT user_id FROM room_presence').all()).toEqual([{ user_id: ACTOR }]); // the owner may stay
    unlockOwnerRooms(db, ACTOR, 'main-complex');
    enterRoomPresence(db, 'vael', 't-den', NOW);
    db.prepare("DELETE FROM room_keys WHERE user_id = 'vael'").run(); // gone some other way
    expect(currentRoom(db, 'vael')).toBeNull();
    expect(db.prepare("SELECT COUNT(*) AS n FROM room_presence WHERE user_id = 'vael'").get()).toEqual({ n: 0 });
  });
});
