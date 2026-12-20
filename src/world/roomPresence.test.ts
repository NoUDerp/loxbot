import { describe, expect, it } from 'vitest';
import { addRoomKey, createRoom, deleteRoom, removeRoomKey } from '../db/repositories/rooms.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { ACTOR, NOW, buildWorld } from '../ai/doEval/world.js';
import { lockOwnerRooms } from './rooms.js';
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

  it('counts only while allowed in: a disbanded room, a lost key, a locked room or another place puts them back outside', () => {
    const db = setup();
    enterRoomPresence(db, 'vael', 't-den', NOW);
    expect(currentRoom(db, 'vael')?.thread_id).toBe('t-den');
    removeRoomKey(db, 't-den', 'vael');
    expect(currentRoom(db, 'vael')).toBeNull();
    addRoomKey(db, 't-den', 'vael');
    expect(currentRoom(db, 'vael')?.thread_id).toBe('t-den');
    lockOwnerRooms(db, ACTOR, 'main-complex');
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
