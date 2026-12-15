import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  CHARACTER_POST_RETENTION_MS, findCharacterPost, forgetCharacterPost, pruneCharacterPosts, recordCharacterPost,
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
  it('is off for a server until a GM turns it on', () => {
    const db = fresh();
    expect(isCharacterPostsEnabled(db)).toBe(false);
    setCharacterPostsEnabled(db, true);
    expect(isCharacterPostsEnabled(db)).toBe(true);
    setCharacterPostsEnabled(db, false);
    expect(isCharacterPostsEnabled(db)).toBe(false);
  });

  it('is off for a player until they opt in', () => {
    const db = fresh();
    createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'thren', locationId: 'L', now: 0 });
    expect(getPlayer(db, 'u1')?.post_as_character).toBe(0);
    setPostAsCharacter(db, 'u1', true);
    expect(getPlayer(db, 'u1')?.post_as_character).toBe(1);
    setPostAsCharacter(db, 'u1', false);
    expect(getPlayer(db, 'u1')?.post_as_character).toBe(0);
  });

  it('adds the player switch to an older database', () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE players (user_id TEXT PRIMARY KEY, character_name TEXT NOT NULL, species TEXT NOT NULL,
      current_location_id TEXT, state TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL)`);
    db.prepare("INSERT INTO players (user_id, character_name, species, created_at) VALUES ('u1', 'Vael', 'thren', 0)").run();
    applySchema(db);
    expect(getPlayer(db, 'u1')?.post_as_character).toBe(0);
  });
});
