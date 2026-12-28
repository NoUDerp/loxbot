import Database from 'better-sqlite3';
import { Collection } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { findCharacterPost, recordCharacterPost } from '../db/repositories/characterPosts.js';
import { newestSceneRows, recordSceneLine } from '../db/repositories/sceneLines.js';

const db = new Database(':memory:');
applySchema(db);
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const messageDelete = (await import('./messageDelete.js')).default;
const messageDeleteBulk = (await import('./messageDeleteBulk.js')).default;

describe('deleting character posts in Discord', () => {
  it('forgets the record of one deleted post, even an uncached one, and of a purge', async () => {
    for (const id of ['a', 'b', 'c']) recordCharacterPost(db, { messageId: id, userId: 'u1', channelId: 'c1', at: 0 });
    await messageDelete.execute({ id: 'a', guildId: 'g1', partial: true });
    expect(findCharacterPost(db, 'a')).toBeUndefined();
    expect(findCharacterPost(db, 'b')).toBeDefined();
    await messageDeleteBulk.execute(new Collection([['b', { id: 'b', guildId: 'g1' }], ['c', { id: 'c', guildId: 'g1' }]]));
    expect(findCharacterPost(db, 'b')).toBeUndefined();
    expect(findCharacterPost(db, 'c')).toBeUndefined();
  });
});

describe('deleting narration lines in Discord (the scene so far, 2026-12-19)', () => {
  it('forgets a deleted line, even an uncached one, and the lines of a purge', async () => {
    const now = Date.now();
    for (const id of ['n1', 'n2', 'n3', 'n4']) recordSceneLine(db, { channelId: 'p1', messageId: id, text: id, at: now });
    await messageDelete.execute({ id: 'n1', guildId: 'g1', partial: true });
    expect(newestSceneRows(db, 'p1', 8).map((r) => r.text)).toEqual(['n2', 'n3', 'n4']);
    await messageDeleteBulk.execute(new Collection([['n2', { id: 'n2', guildId: 'g1' }], ['n3', { id: 'n3', guildId: 'g1' }]]));
    expect(newestSceneRows(db, 'p1', 8).map((r) => r.text)).toEqual(['n4']);
  });
});
