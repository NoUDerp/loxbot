import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, retireLocation } from '../db/repositories/locations.js';
import { createPlayer, setPlayerLocation } from '../db/repositories/players.js';
import { createRoom } from '../db/repositories/rooms.js';
import { notHereReason, placeOfChannel } from './notHere.js';

// Operators see every place's channel (2026-12-21): an action typed in a place where the character
// isn't is refused, privately, and nothing is done.
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'P', place: 'dock', name: 'Dock', now: 0 });
  upsertLocation(db, { id: 'pier', planet: 'P', place: 'pier', name: 'Pier', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'Kestrel', species: 's', locationId: 'dock', now: 0 });
  createRoom(db, { threadId: 'den', locationId: 'pier', ownerId: 'u2', name: 'Den' });
  return db;
}

describe('placeOfChannel', () => {
  it("a place's channel, a room thread there, or any thread under the place's channel; else none", () => {
    const db = world();
    expect(placeOfChannel(db, 'dock')).toBe('dock');
    expect(placeOfChannel(db, 'den')).toBe('pier');
    expect(placeOfChannel(db, 'den', 'pier')).toBe('pier');
    expect(placeOfChannel(db, 'some-thread', 'pier')).toBe('pier');
    expect(placeOfChannel(db, 'off-topic')).toBeNull();
    expect(placeOfChannel(db, 'some-thread', 'off-topic')).toBeNull();
  });

  it('a retired place is no place', () => {
    const db = world();
    retireLocation(db, 'pier');
    expect(placeOfChannel(db, 'pier')).toBeNull();
    expect(placeOfChannel(db, 'den')).toBeNull();
  });
});

describe('notHereReason', () => {
  it("in another place's channel or thread: refused, saying where the character is", () => {
    const db = world();
    const reply = "Your character isn't here, so nothing was done. They're at <#dock>.";
    expect(notHereReason(db, 'u1', 'pier')).toBe(reply);
    expect(notHereReason(db, 'u1', 'den', 'pier')).toBe(reply);
    expect(notHereReason(db, 'u1', 'some-thread', 'pier')).toBe(reply);
  });

  it("where the character is, a thread there, or a channel that is no place: fine", () => {
    const db = world();
    expect(notHereReason(db, 'u1', 'dock')).toBeNull();
    expect(notHereReason(db, 'u1', 'some-thread', 'dock')).toBeNull();
    expect(notHereReason(db, 'u1', 'off-topic')).toBeNull();
  });

  it('travelling: refused in any place', () => {
    const db = world();
    setPlayerLocation(db, 'u1', null);
    expect(notHereReason(db, 'u1', 'dock')).toBe("Your character isn't here, so nothing was done. They're travelling.");
  });

  it('no character: left to the command', () => {
    const db = world();
    expect(notHereReason(db, 'nobody', 'pier')).toBeNull();
  });
});
