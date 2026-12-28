import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, setCharacterProfile } from '../db/repositories/players.js';
import { newestSceneRows, recordSceneLine } from '../db/repositories/sceneLines.js';
import { saveStoryNotes, setWorldEvent } from '../db/repositories/storyNotes.js';
import type { Completer, SafetyClassifier } from './llmClient.js';
import { setAiBlocked, setSceneLineCount, SCENE_LINES_DEFAULT, SCENE_LINES_MAX, sceneLinesStatus } from './narration.js';
import { addServerTerm } from './safety/blocklist.js';
import { EMPTY_MEMORY, memoryFor } from './storyMemory.js';

/** Story memory (2026-12-27): what a prompt gets from a place's lines, its notes and the world events. */
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  createPlayer(db, { userId: 'u-marrow', characterName: 'Marrow', species: 'human', locationId: 'dock', now: 0 });
  createPlayer(db, { userId: 'u-kes', characterName: 'Kes', species: 'fox', locationId: 'dock', now: 0 });
  createPlayer(db, { userId: 'u-pip', characterName: 'Pip', species: 'otter', locationId: 'dock', now: 0 });
  setCharacterProfile(db, 'u-pip', { bio: 'Pip is 15 and new to the port.' });
  return db;
}
function classifier() {
  const seen: string[] = [];
  const complete = (async (_system: string, user: string) => {
    seen.push(user);
    return user.includes('UNSAFE') ? 'UNSAFE harassment' : 'SAFE';
  }) as Completer;
  return { c: [{ name: 'stub', complete }] as SafetyClassifier[], seen };
}
const DOCK = { channelId: 'dock', room: false };
let n = 0;
const line = (db: Database.Database, text: string, at: number, player?: string) =>
  recordSceneLine(db, { channelId: 'dock', messageId: `m${n++}`, text, at, ...(player ? { kind: 'player' as const, authorId: player } : {}) });
const configRows = (db: Database.Database) => db.prepare('SELECT key, value FROM config ORDER BY key').all();

describe('memoryFor', () => {
  it('the defaults: 12 lines, at most 20, and no time limit in what the GM is told', () => {
    expect([SCENE_LINES_DEFAULT, SCENE_LINES_MAX]).toEqual([12, 20]);
    const db = world();
    expect(sceneLinesStatus(db)).toBe('The narrator sees up to 12 recent lines from the same place and its story notes, with no time limit.');
    setSceneLineCount(db, 0);
    expect(sceneLinesStatus(db)).toBe('The narrator sees no earlier lines and no story notes (scene-lines is 0).');
  });

  it('gives the newest N lines however old, oldest first, and the narration among them', async () => {
    const db = world();
    setSceneLineCount(db, 3);
    line(db, 'Long ago, a storm.', 0);
    line(db, 'Marrow steps in.', 10 * 86_400_000);
    line(db, 'Kes: Evening.', 10 * 86_400_000 + 1, 'u-kes');
    line(db, 'Marrow nods.', 10 * 86_400_000 + 2);
    const m = await memoryFor(db, DOCK, classifier().c, 20 * 86_400_000);
    expect(m.lines).toEqual(['Marrow steps in.', 'Kes: Evening.', 'Marrow nods.']);
    expect(m.narration).toEqual(['Marrow steps in.', 'Marrow nods.']);
  });

  it("screens a player's line once, on first use; a refused one is never given; no strike, no alert, no audit", async () => {
    const db = world();
    line(db, 'Kes: Hello there.', 1, 'u-kes');
    line(db, 'Kes: UNSAFE words.', 2, 'u-kes');
    line(db, 'Marrow waves.', 3);
    const { c, seen } = classifier();
    const before = configRows(db);
    const first = await memoryFor(db, DOCK, c, 10);
    const second = await memoryFor(db, DOCK, c, 11);
    expect(first.lines).toEqual(['Kes: Hello there.', 'Marrow waves.']);
    expect(second.lines).toEqual(first.lines);
    expect(seen).toHaveLength(2); // once each, never the narration
    expect(newestSceneRows(db, 'dock', 5).map((r) => r.screened)).toEqual(['ok', 'refused', null]);
    expect(configRows(db)).toEqual(before);
    expect(db.prepare('SELECT count(*) n FROM ai_audit').get()).toEqual({ n: 0 });
  });

  it('a screening that fails leaves the line out this time and unscreened', async () => {
    const db = world();
    line(db, 'Kes: Hello.', 1, 'u-kes');
    const broken = [{ name: 'down', complete: (async () => { throw new Error('down'); }) as Completer }];
    expect((await memoryFor(db, DOCK, broken, 10)).lines).toEqual([]);
    expect(newestSceneRows(db, 'dock', 1)[0].screened).toBeNull();
    expect((await memoryFor(db, DOCK, classifier().c, 11)).lines).toEqual(['Kes: Hello.']);
  });

  it('leaves out a line or bullet with a blocked word, naming an AI-blocked player, or with romance naming someone under 18', async () => {
    const db = world();
    addServerTerm(db, 'grimtune');
    line(db, 'A grimtune plays.', 1);
    line(db, 'Kes winks.', 2);
    line(db, 'Pip blushes at a kiss.', 3);
    line(db, 'The lamps hum.', 4);
    saveStoryNotes(db, 'dock', ['Kes found a map.', 'A grimtune played.', 'Pip and Marrow shared a kiss.', 'The tide rose.'], 'ai', 5);
    setAiBlocked(db, 'u-kes', true);
    const m = await memoryFor(db, DOCK, classifier().c, 10);
    expect(m.lines).toEqual(['The lamps hum.']);
    expect(m.notes).toEqual(['The tide rose.']);
  });

  it("an AI-blocked player's name is caught as the cards write it, escaped (review, 2026-12-28)", async () => {
    const db = world();
    createPlayer(db, { userId: 'u-mar', characterName: 'Mar*row', species: 'human', locationId: 'dock', now: 0 });
    createPlayer(db, { userId: 'u-kv', characterName: 'Kes_Vael', species: 'human', locationId: 'dock', now: 0 });
    line(db, '*Mar\\*row is slain by Rock Mite. Their corpse remains.*', 1);
    line(db, '*Kes\\_Vael finishes mining and collects 3 Ore.*', 2);
    line(db, 'The lamps hum.', 3);
    setAiBlocked(db, 'u-mar', true);
    setAiBlocked(db, 'u-kv', true);
    expect((await memoryFor(db, DOCK, classifier().c, 10)).lines).toEqual(['The lamps hum.']);
  });

  it('hides numbers and clips to 400 in lines, notes and world', async () => {
    const db = world();
    line(db, `Marrow pays 300 credits. ${'long '.repeat(120)}`, 1);
    saveStoryNotes(db, 'dock', ['Kes lost 50 credits at dice.'], 'ai', 2);
    setWorldEvent(db, 'bar', 'A brawl broke 3 tables at the bar.', 3);
    const m = await memoryFor(db, DOCK, classifier().c, 10);
    expect(m.lines[0]).toMatch(/^Marrow pays credits\./);
    expect(m.lines[0].length).toBeLessThanOrEqual(400);
    expect(m.notes).toEqual(['Kes lost credits at dice.']);
    expect(m.world).toEqual(['A brawl broke tables at the bar.']);
  });

  it("world: the other places' newest lines, at most 150 words, never its own; a room gets them too (review: rumours come in)", async () => {
    const db = world();
    setWorldEvent(db, 'dock', 'Our own line.', 9);
    for (let i = 0; i < 8; i++) setWorldEvent(db, `p${i}`, `${'word '.repeat(29)}end${'abcdefgh'[i]}.`, i);
    const m = await memoryFor(db, DOCK, classifier().c, 10);
    expect(m.world.length).toBe(5); // 30 words each: 150
    expect(m.world[0]).toMatch(/endh\.$/);
    expect(m.world.some((w) => w.includes('Our own'))).toBe(false);
    expect((await memoryFor(db, { channelId: 'den', room: true }, classifier().c, 10)).world).toHaveLength(5);
  });

  it("the narrator's own notes from before the filter are filtered when used; a GM's are not (2026-12-28)", async () => {
    const db = world();
    saveStoryNotes(db, 'dock', ['The tide rose.', 'Vael gave Kestrel the key to their ship.'], 'ai', 1);
    expect((await memoryFor(db, DOCK, classifier().c, 10)).notes).toEqual(['The tide rose.']);
    saveStoryNotes(db, 'dock', ['The tide rose.', 'Vael gave Kestrel the money.'], 'gm-1', 2);
    expect((await memoryFor(db, DOCK, classifier().c, 10)).notes).toEqual(['The tide rose.', 'Vael gave Kestrel the money.']);
  });

  it('notes are trimmed to whole bullets within 120 words', async () => {
    const db = world();
    saveStoryNotes(db, 'dock', [`${'a '.repeat(59)}one.`, `${'b '.repeat(59)}two.`, 'three.'], 'ai', 1);
    expect((await memoryFor(db, DOCK, classifier().c, 10)).notes).toHaveLength(2);
  });

  it('the count is 0: nothing at all, nothing screened', async () => {
    const db = world();
    setSceneLineCount(db, 0);
    line(db, 'Kes: Hi.', 1, 'u-kes');
    saveStoryNotes(db, 'dock', ['Something.'], 'ai', 1);
    setWorldEvent(db, 'bar', 'Elsewhere.', 1);
    const { c, seen } = classifier();
    expect(await memoryFor(db, DOCK, c, 10)).toEqual(EMPTY_MEMORY);
    expect(seen).toHaveLength(0);
  });

  it("the interpreter's 4: opts.lines", async () => {
    const db = world();
    for (let i = 0; i < 8; i++) line(db, `Line ${'abcdefgh'[i]}.`, i);
    expect((await memoryFor(db, DOCK, classifier().c, 10, { lines: 4 })).lines).toEqual(['Line e.', 'Line f.', 'Line g.', 'Line h.']);
  });
});
