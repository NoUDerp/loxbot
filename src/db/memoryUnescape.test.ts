import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema, storyMemoryReady, unescapeStoryMemory, STORY_RETRY_MS } from './schema.js';
import { rememberSceneLine } from '../discord/aiIdentity.js';
import { maybeFold } from '../ai/storyFold.js';
import { saveGmStory, storyMemoryStatus, storyEditRefusal, STORY_EDIT_NOT_READY } from '../discord/storyAdmin.js';
import { setNarrationEnabled } from '../ai/narration.js';
import { newestSceneRows, recordSceneLine } from './repositories/sceneLines.js';
import { getStoryNotes, saveStoryNotes, setWorldEvent, worldEventsExcept } from './repositories/storyNotes.js';

// Story memory keeps names as typed since 2026-12-30 (review); what was saved before kept the escapes a posted line
// puts before them. Opening the world unescapes it once.
describe('story memory saved before names were kept as typed (review, 2026-12-30)', () => {
  it("is unescaped once: narrated lines, the narrator's notes and every world line; never a player's words or a GM's notes", () => {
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

describe('the one-time unescape, at its edges (review, 2026-12-30)', () => {
  const opened = () => {
    const db = new Database(':memory:');
    applySchema(db);
    return db;
  };

  it("unescapes a GM's world line too: world lines don't say who wrote them", () => {
    const db = opened();
    setWorldEvent(db, 'dock', 'Mind the Ka\\_e.', 3); // as /ai story edit writes one
    db.pragma('user_version = 0');
    applySchema(db);
    expect(worldEventsExcept(db, 'elsewhere').map((w) => w.line)).toEqual(['Mind the Ka_e.']);
  });

  it('leaves notes it cannot read as they are, and anything in them that is not text', () => {
    const db = opened();
    db.prepare("INSERT INTO story_notes (channel_id, notes, updated_at, updated_by) VALUES ('a', 'not json', 1, 'ai'), ('b', ?, 1, 'ai')").run(JSON.stringify(['Ka\\_e', 3]));
    db.pragma('user_version = 0');
    applySchema(db);
    const raw = (id: string) => (db.prepare('SELECT notes FROM story_notes WHERE channel_id = ?').get(id) as { notes: string }).notes;
    expect(raw('a')).toBe('not json');
    expect(JSON.parse(raw('b'))).toEqual(['Ka_e', 3]);
  });

  it('failing part way: nothing changes, the world still opens, and it is tried again next time', () => {
    const db = opened();
    recordSceneLine(db, { channelId: 'dock', messageId: 'm1', text: 'Ka\\_e arrives.', at: 1 });
    setWorldEvent(db, 'dock', 'Ka\\_e reached the dock.', 3);
    db.exec("CREATE TRIGGER no_world BEFORE UPDATE ON world_events BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    db.pragma('user_version = 0');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => applySchema(db)).not.toThrow();
    expect(warn).toHaveBeenCalled();
    expect(newestSceneRows(db, 'dock', 8).map((r) => r.text)).toEqual(['Ka\\_e arrives.']); // rolled back
    expect(db.pragma('user_version', { simple: true })).toBe(0);
    db.exec('DROP TRIGGER no_world');
    applySchema(db);
    expect(newestSceneRows(db, 'dock', 8).map((r) => r.text)).toEqual(['Ka_e arrives.']);
    expect(db.pragma('user_version', { simple: true })).toBe(1);
    warn.mockRestore();
  });
});

describe('the one-time unescape, retried (fifth review, 2026-12-30)', () => {
  const opened = () => {
    const db = new Database(':memory:');
    applySchema(db);
    return db;
  };

  it("until it has run, story memory saves nothing new, so the retry unescapes all of it", async () => {
    const db = opened();
    setNarrationEnabled(db, true);
    recordSceneLine(db, { channelId: 'dock', messageId: 'old', text: 'Ka\\_e arrives.', at: 500 });
    for (let i = 1; i <= 5; i++) recordSceneLine(db, { channelId: 'dock', messageId: `m${i}`, text: `Line ${i}.`, at: 500 + i }); // enough to fold
    setWorldEvent(db, 'dock', 'Ka\\_e reached the dock.', 500);
    db.exec("CREATE TRIGGER no_world BEFORE UPDATE ON world_events BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    db.pragma('user_version = 0');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    applySchema(db); // fails, rolled back
    expect(warn.mock.calls[0]?.[0]).toContain(db.name); // which world
    expect(storyMemoryReady(db)).toBe(false);
    // Nothing new is kept, folded or edited meanwhile.
    rememberSceneLine(db, { id: 'new', channelId: 'dock' }, 'A sign reads \\*closed\\*.');
    expect(newestSceneRows(db, 'dock', 8).map((r) => r.text)).toEqual(['Ka\\_e arrives.', 'Line 1.', 'Line 2.', 'Line 3.', 'Line 4.', 'Line 5.']);
    const ready = <T extends object>(f: T) => Object.assign(f, { ready: () => true });
    const ai = { narrator: ready(async () => '{"notes": [], "world": null}'), safety: [{ name: 's', complete: ready(async () => 'SAFE') }] } as never;
    expect(await maybeFold(db, 'dock', { ai, now: 1, room: false })).toBe('skipped'); // ready to fold, but waiting
    expect(await saveGmStory(db, 'dock', 'A point.', '', 'gm1', [], 1)).toMatch(/^Story memory is still being updated/);
    db.exec('DROP TRIGGER no_world');
    applySchema(db);
    expect(storyMemoryReady(db)).toBe(true);
    expect(newestSceneRows(db, 'dock', 8).map((r) => r.text)[0]).toBe('Ka_e arrives.');
    expect(worldEventsExcept(db, 'elsewhere').map((w) => w.line)).toEqual(['Ka_e reached the dock.']);
    rememberSceneLine(db, { id: 'new', channelId: 'dock' }, 'A sign reads \\*closed\\*.');
    expect(newestSceneRows(db, 'dock', 8).map((r) => r.text)).toContain('A sign reads *closed*.');
    warn.mockRestore();
  });

  it('checks the version again inside its transaction: already done, nothing changes', () => {
    const db = opened(); // user_version is 1
    recordSceneLine(db, { channelId: 'dock', messageId: 'm1', text: 'A sign reads \\*closed\\*.', at: 1 });
    unescapeStoryMemory(db);
    expect(newestSceneRows(db, 'dock', 8).map((r) => r.text)).toEqual(['A sign reads \\*closed\\*.']);
  });
});

describe('a world waiting for the clean-up tries again on its own (seventh review, 2026-12-31)', () => {
  it('every 5 minutes, without a restart; /ai status and /ai story edit say so meanwhile', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const db = new Database(':memory:');
    applySchema(db);
    recordSceneLine(db, { channelId: 'dock', messageId: 'old', text: 'Ka\\_e arrives.', at: 1 });
    setWorldEvent(db, 'dock', 'Ka\\_e reached the dock.', 1);
    db.exec("CREATE TRIGGER no_world BEFORE UPDATE ON world_events BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    db.pragma('user_version = 0');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    applySchema(db); // fails
    expect(storyMemoryStatus(db)).toMatch(/^⚠️ Story memory is waiting for a one-time update/);
    expect(storyEditRefusal(db)).toBe(STORY_EDIT_NOT_READY);
    db.exec('DROP TRIGGER no_world');
    vi.setSystemTime(1_000_000 + STORY_RETRY_MS - 1);
    expect(storyMemoryReady(db)).toBe(false); // not yet tried again
    expect(newestSceneRows(db, 'dock', 8).map((r) => r.text)).toEqual(['Ka\\_e arrives.']);
    vi.setSystemTime(1_000_000 + STORY_RETRY_MS);
    expect(storyMemoryReady(db)).toBe(true); // tried again, and done
    expect(newestSceneRows(db, 'dock', 8).map((r) => r.text)).toEqual(['Ka_e arrives.']);
    expect([storyMemoryStatus(db), storyEditRefusal(db)]).toEqual([null, null]);
    warn.mockRestore();
    vi.useRealTimers();
  });

  it("removes a setting an older build may have left behind", () => {
    const db = new Database(':memory:');
    applySchema(db);
    db.prepare("INSERT INTO config (key, value) VALUES ('story_unescape_before', '{}')").run();
    db.pragma('user_version = 0');
    applySchema(db);
    expect(db.prepare("SELECT COUNT(*) AS n FROM config WHERE key = 'story_unescape_before'").get()).toEqual({ n: 0 });
  });
});
