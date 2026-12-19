import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { pruneSafetyRecords } from '../../ai/safety/retention.js';
import { applySchema } from '../schema.js';
import {
  SCENE_LINE_RETENTION_MS, SCENE_WINDOW_MS, forgetSceneLine, forgetSceneLines, pruneSceneLines, recentSceneLines, recordSceneLine,
} from './sceneLines.js';

const fresh = () => {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
};
const HOUR = 60 * 60 * 1000;

/** The scene so far (2026-12-19): lines posted in a place, for the narrator's next line there. */
describe('scene lines', () => {
  it('keeps a day and offers two hours', () => {
    expect(SCENE_LINE_RETENTION_MS).toBe(24 * HOUR);
    expect(SCENE_WINDOW_MS).toBe(2 * HOUR);
  });

  it("returns a place's newest lines within the window, oldest first", () => {
    const db = fresh();
    const now = 10 * HOUR;
    recordSceneLine(db, { channelId: 'c1', messageId: 'm0', text: 'too old', at: now - 2 * HOUR - 1 });
    recordSceneLine(db, { channelId: 'c1', messageId: 'm1', text: 'one', at: now - HOUR });
    recordSceneLine(db, { channelId: 'c2', messageId: 'm2', text: 'elsewhere', at: now - HOUR });
    recordSceneLine(db, { channelId: 'c1', messageId: 'm3', text: 'two', at: now - 60_000 });
    recordSceneLine(db, { channelId: 'c1', messageId: 'm4', text: 'three', at: now - 60_000 });
    // Posted after `now`, while a /do waited for its 👍 (review, 2026-12-19): part of the scene too.
    recordSceneLine(db, { channelId: 'c1', messageId: 'm5', text: 'posted during the wait', at: now + 60_000 });
    expect(recentSceneLines(db, 'c1', now, 5)).toEqual(['one', 'two', 'three', 'posted during the wait']);
    expect(recentSceneLines(db, 'c1', now, 2)).toEqual(['three', 'posted during the wait']);
    expect(recentSceneLines(db, 'c1', now, 0)).toEqual([]);
    expect(recentSceneLines(db, 'c3', now, 5)).toEqual([]);
  });

  it('forgets a line by its message, one or many', () => {
    const db = fresh();
    for (const id of ['m1', 'm2', 'm3']) recordSceneLine(db, { channelId: 'c1', messageId: id, text: id, at: 100 });
    forgetSceneLine(db, 'm2');
    expect(recentSceneLines(db, 'c1', 200, 5)).toEqual(['m1', 'm3']);
    forgetSceneLines(db, ['m1', 'm3', 'unknown']);
    expect(recentSceneLines(db, 'c1', 200, 5)).toEqual([]);
    forgetSceneLines(db, []);
  });

  it('records a message once', () => {
    const db = fresh();
    recordSceneLine(db, { channelId: 'c1', messageId: 'm1', text: 'first', at: 100 });
    recordSceneLine(db, { channelId: 'c1', messageId: 'm1', text: 'edited', at: 150 });
    expect(recentSceneLines(db, 'c1', 200, 5)).toEqual(['edited']);
  });

  it('deletes lines over a day old, on every write and in the hourly sweep', () => {
    const db = fresh();
    recordSceneLine(db, { channelId: 'c1', messageId: 'm1', text: 'old', at: 0 });
    recordSceneLine(db, { channelId: 'c1', messageId: 'm2', text: 'new', at: SCENE_LINE_RETENTION_MS + 1 });
    const count = () => (db.prepare('SELECT COUNT(*) AS n FROM scene_lines').get() as { n: number }).n;
    expect(count()).toBe(1);
    expect(pruneSceneLines(db, 3 * SCENE_LINE_RETENTION_MS)).toBe(1);
    recordSceneLine(db, { channelId: 'c1', messageId: 'm3', text: 'x', at: 5 * SCENE_LINE_RETENTION_MS });
    pruneSafetyRecords(db, 7 * SCENE_LINE_RETENTION_MS);
    expect(count()).toBe(0);
  });
});
