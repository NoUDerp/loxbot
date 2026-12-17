import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  CHARACTER_POST_RETENTION_MS, findCharacterPost, forgetCharacterPost, latestCharacterPosts, pruneCharacterPosts, recordCharacterPost,
} from './characterPosts.js';
import { isCharacterPostsEnabled, setCharacterPostsEnabled } from './config.js';
import { createPlayer, getPlayer, setPostAsCharacter } from './players.js';

const fresh = () => {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
};

describe('character posts record', () => {
  it('records who posted a character message and finds it by message id', () => {
    const db = fresh();
    recordCharacterPost(db, { messageId: 'm1', userId: 'u1', channelId: 'c1', at: 5 });
    expect(findCharacterPost(db, 'm1')).toEqual({ messageId: 'm1', userId: 'u1', channelId: 'c1', at: 5 });
    expect(findCharacterPost(db, 'm2')).toBeUndefined();
  });

  it("finds a player's latest posts in one channel, newest first (for /edit, 2026-12-17)", () => {
    const db = fresh();
    recordCharacterPost(db, { messageId: 'a', userId: 'u1', channelId: 'c1', at: 1 });
    recordCharacterPost(db, { messageId: 'b', userId: 'u1', channelId: 'c1', at: 3 });
    recordCharacterPost(db, { messageId: 'c', userId: 'u1', channelId: 'c2', at: 4 }); // another channel
    recordCharacterPost(db, { messageId: 'd', userId: 'u2', channelId: 'c1', at: 5 }); // another player
    recordCharacterPost(db, { messageId: 'e', userId: 'u1', channelId: 'c1', at: 3 }); // same time: the later record
    expect(latestCharacterPosts(db, 'u1', 'c1', 5).map((p) => p.messageId)).toEqual(['e', 'b', 'a']);
    expect(latestCharacterPosts(db, 'u1', 'c1', 1).map((p) => p.messageId)).toEqual(['e']);
    expect(latestCharacterPosts(db, 'u3', 'c1', 5)).toEqual([]);
  });

  it('forgets a deleted post', () => {
    const db = fresh();
    recordCharacterPost(db, { messageId: 'm1', userId: 'u1', channelId: 'c1', at: 5 });
    forgetCharacterPost(db, 'm1');
    expect(findCharacterPost(db, 'm1')).toBeUndefined();
  });

  it('keeps posts 180 days, then prunes them', () => {
    const db = fresh();
    const now = 1_000 * CHARACTER_POST_RETENTION_MS;
    recordCharacterPost(db, { messageId: 'old', userId: 'u1', channelId: 'c1', at: now - CHARACTER_POST_RETENTION_MS - 1 });
    recordCharacterPost(db, { messageId: 'edge', userId: 'u1', channelId: 'c1', at: now - CHARACTER_POST_RETENTION_MS });
    recordCharacterPost(db, { messageId: 'new', userId: 'u1', channelId: 'c1', at: now });
    expect(CHARACTER_POST_RETENTION_MS).toBe(180 * 24 * 60 * 60 * 1000);
    expect(pruneCharacterPosts(db, now)).toBe(1);
    expect(findCharacterPost(db, 'old')).toBeUndefined();
    expect(findCharacterPost(db, 'edge')).toBeDefined();
    expect(findCharacterPost(db, 'new')).toBeDefined();
  });

  it('survives applying the schema again', () => {
    const db = fresh();
    recordCharacterPost(db, { messageId: 'm1', userId: 'u1', channelId: 'c1', at: 5 });
    applySchema(db);
    expect(findCharacterPost(db, 'm1')).toBeDefined();
  });
});

describe('character posts switches', () => {
  it('is on for a server unless a GM turns it off (opt-out since 2026-12-17)', () => {
    const db = fresh();
    expect(isCharacterPostsEnabled(db)).toBe(true);
    setCharacterPostsEnabled(db, false);
    expect(isCharacterPostsEnabled(db)).toBe(false);
    setCharacterPostsEnabled(db, true);
    expect(isCharacterPostsEnabled(db)).toBe(true);
  });

  it('is on for a new player, who can turn it off and on again', () => {
    const db = fresh();
    createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'thren', locationId: 'L', now: 0 });
    expect(getPlayer(db, 'u1')?.post_as_character).toBe(1);
    setPostAsCharacter(db, 'u1', false);
    expect(getPlayer(db, 'u1')?.post_as_character).toBe(0);
    setPostAsCharacter(db, 'u1', true);
    expect(getPlayer(db, 'u1')?.post_as_character).toBe(1);
  });

  it("keeps a player's choice when they rejoin: off stays off", () => {
    const db = fresh();
    createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'thren', locationId: 'L', now: 0 });
    setPostAsCharacter(db, 'u1', false);
    createPlayer(db, { userId: 'u1', characterName: 'Mira', species: 'thren', locationId: 'L', now: 5 });
    expect(getPlayer(db, 'u1')?.post_as_character).toBe(0);
  });

  const olderDb = () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE players (user_id TEXT PRIMARY KEY, character_name TEXT NOT NULL, species TEXT NOT NULL,
      current_location_id TEXT, state TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL)`);
    db.prepare("INSERT INTO players (user_id, character_name, species, created_at) VALUES ('u1', 'Vael', 'thren', 0)").run();
    return db;
  };

  it('adds the player switch to an older database, on', () => {
    const db = olderDb();
    applySchema(db);
    expect(getPlayer(db, 'u1')?.post_as_character).toBe(1);
    // A new player there is on too.
    createPlayer(db, { userId: 'u2', characterName: 'Mira', species: 'thren', locationId: 'L', now: 1 });
    expect(getPlayer(db, 'u2')?.post_as_character).toBe(1);
  });

  it('upgrades a database from before this change: the column there defaults to 0, the players are at 0, and no marker', () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE players (user_id TEXT PRIMARY KEY, character_name TEXT NOT NULL, species TEXT NOT NULL,
      current_location_id TEXT, state TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL,
      post_as_character INTEGER NOT NULL DEFAULT 0)`);
    db.exec('CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    db.prepare("INSERT INTO players (user_id, character_name, species, created_at) VALUES ('u1', 'Vael', 'thren', 0)").run();
    applySchema(db);
    expect(getPlayer(db, 'u1')?.post_as_character).toBe(1);
    // The column's default there is still 0: a new player is on all the same.
    createPlayer(db, { userId: 'u2', characterName: 'Mira', species: 'thren', locationId: 'L', now: 1 });
    expect(getPlayer(db, 'u2')?.post_as_character).toBe(1);
  });

  it('switches existing players on once, where the server switch was never set (nobody could have chosen)', () => {
    const db = fresh();
    db.prepare("DELETE FROM config WHERE key = 'post_as_character_opt_out'").run(); // as before this change
    createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'thren', locationId: 'L', now: 0 });
    createPlayer(db, { userId: 'u2', characterName: 'Mira', species: 'thren', locationId: 'L', now: 0 });
    db.prepare('UPDATE players SET post_as_character = 0').run();
    applySchema(db);
    expect([getPlayer(db, 'u1')?.post_as_character, getPlayer(db, 'u2')?.post_as_character]).toEqual([1, 1]);
    // Once only: a later opt-out survives the next start.
    setPostAsCharacter(db, 'u1', false);
    applySchema(db);
    expect(getPlayer(db, 'u1')?.post_as_character).toBe(0);
  });

  it("leaves players alone where a GM had set the server switch (they could have chosen)", () => {
    for (const was of [true, false]) {
      const db = fresh();
      db.prepare("DELETE FROM config WHERE key = 'post_as_character_opt_out'").run();
      setCharacterPostsEnabled(db, was);
      createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'thren', locationId: 'L', now: 0 });
      db.prepare('UPDATE players SET post_as_character = 0').run();
      applySchema(db);
      expect(getPlayer(db, 'u1')?.post_as_character, String(was)).toBe(0);
    }
  });
});
