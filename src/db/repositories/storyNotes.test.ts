import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  clearStoryNotes, countFold, foldsToday, getStoryNotes, saveStoryNotes, setRetryAfter, setWorldEvent, worldEventsExcept,
} from './storyNotes.js';

const fresh = () => {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
};
const T = Date.UTC(2026, 11, 28, 12);
const DAY = 86_400_000;

/** Story memory (2026-12-27): a place's story notes, and the world events. */
describe('story notes', () => {
  it("saves, reads and clears a place's notes and world line; clearing all clears both tables", () => {
    const db = fresh();
    expect(getStoryNotes(db, 'c1')).toBeNull();
    saveStoryNotes(db, 'c1', ['Marrow found a key.', 'A storm passed.'], 'ai', T);
    setRetryAfter(db, 'c1', 7);
    expect(getStoryNotes(db, 'c1')).toEqual({ notes: ['Marrow found a key.', 'A storm passed.'], updatedAt: T, updatedBy: 'ai', retryAfterLine: 7 });
    saveStoryNotes(db, 'c1', ['Edited.'], 'gm-1', T + 1);
    expect(getStoryNotes(db, 'c1')).toEqual({ notes: ['Edited.'], updatedAt: T + 1, updatedBy: 'gm-1', retryAfterLine: null });
    saveStoryNotes(db, 'c2', ['Two.'], 'ai', T);
    setWorldEvent(db, 'c1', 'Marrow found a key at the docks.', T);
    setWorldEvent(db, 'c2', 'A brawl at the bar.', T);
    clearStoryNotes(db, 'c1');
    expect(getStoryNotes(db, 'c1')).toBeNull();
    expect(worldEventsExcept(db, 'none').map((w) => w.channelId)).toEqual(['c2']);
    clearStoryNotes(db);
    expect([getStoryNotes(db, 'c2'), worldEventsExcept(db, 'none')]).toEqual([null, []]);
  });

  it('a retry mark before any notes exist is kept', () => {
    const db = fresh();
    setRetryAfter(db, 'c1', 3);
    expect(getStoryNotes(db, 'c1')).toMatchObject({ notes: [], retryAfterLine: 3 });
  });

  it('worldEventsExcept leaves the place out, newest first, at most 8; null removes a line', () => {
    const db = fresh();
    for (let i = 0; i < 10; i++) setWorldEvent(db, `c${i}`, `line ${i}`, T + i);
    const got = worldEventsExcept(db, 'c9');
    expect(got.map((w) => w.channelId)).toEqual(['c8', 'c7', 'c6', 'c5', 'c4', 'c3', 'c2', 'c1']);
    expect(got[0]).toEqual({ channelId: 'c8', line: 'line 8', at: T + 8 });
    setWorldEvent(db, 'c8', null, T + 20);
    expect(worldEventsExcept(db, 'c9', 2).map((w) => w.channelId)).toEqual(['c7', 'c6']);
  });

  it('counts folds per UTC day', () => {
    const db = fresh();
    countFold(db, T);
    countFold(db, T + 1);
    expect(foldsToday(db, T + 2)).toBe(2);
    expect(foldsToday(db, T + DAY)).toBe(0);
  });
});
