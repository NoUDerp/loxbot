import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from './schema.js';
import { newestSceneRows, recordSceneLine } from './repositories/sceneLines.js';
import { getStoryNotes, saveStoryNotes, setWorldEvent, worldEventsExcept } from './repositories/storyNotes.js';

// Story memory keeps names as typed since 2026-12-30 (review); what was saved before kept the escapes a posted line
// puts before them. Opening the world unescapes it once.
describe('story memory saved before names were kept as typed (review, 2026-12-30)', () => {
  it("is unescaped once: narrated lines, the narrator's notes and world lines; never a player's words or a GM's notes", () => {
    const db = new Database(':memory:');
    applySchema(db);
    recordSceneLine(db, { channelId: 'dock', messageId: 'm1', text: 'Ka\\_e arrives.', at: 1 });
    recordSceneLine(db, { channelId: 'dock', messageId: 'm2', text: 'I said \\*hi\\*', at: 2, kind: 'player', authorId: 'u1' });
    saveStoryNotes(db, 'dock', ['Ka\\_e came to the dock.'], 'ai', 3);
    saveStoryNotes(db, 'den', ['Mind the \\*step\\*.'], 'gm1', 3);
    setWorldEvent(db, 'dock', 'Ka\\_e reached the dock.', 3);
    db.pragma('user_version = 0'); // as a world opened before this change
    applySchema(db);
    expect(newestSceneRows(db, 'dock', 8).map((r) => r.text)).toEqual(['Ka_e arrives.', 'I said \\*hi\\*']);
    expect(getStoryNotes(db, 'dock')?.notes).toEqual(['Ka_e came to the dock.']);
    expect(getStoryNotes(db, 'den')?.notes).toEqual(['Mind the \\*step\\*.']);
    expect(worldEventsExcept(db, 'elsewhere').map((w) => w.line)).toEqual(['Ka_e reached the dock.']);
    // Once: a line saved since, with a name that really has a backslash in it, is left alone.
    recordSceneLine(db, { channelId: 'dock', messageId: 'm3', text: 'Va\\*l waves.', at: 4 });
    applySchema(db);
    expect(newestSceneRows(db, 'dock', 8).map((r) => r.text).at(-1)).toBe('Va\\*l waves.');
  });
});
