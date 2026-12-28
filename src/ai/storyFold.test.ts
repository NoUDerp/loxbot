import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { listAudit } from '../db/repositories/aiAudit.js';
import { createPlayer } from '../db/repositories/players.js';
import { newestSceneRows, recordSceneLine, unfoldedRows } from '../db/repositories/sceneLines.js';
import { foldsToday, getStoryNotes, saveStoryNotes, setWorldEvent, worldEventsExcept } from '../db/repositories/storyNotes.js';
import type { AiClients, Completer } from './llmClient.js';
import { getNarrationUsage, setNarrationDailyCap, setNarrationEnabled, setSceneLineCount } from './narration.js';
import type { SafetyClassifier } from './safety/classifier.js';
import { setSafetyAlertSink } from './safety/alerts.js';
import { flagCount, isAiPaused, strikeCount } from './safety/strikes.js';
import { foldPrompt, maybeFold, parseFold } from './storyFold.js';

/** Story memory (2026-12-27): folding a place's lines into its story notes and the world events. */
const NOW = Date.UTC(2026, 11, 28, 12);
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  setNarrationEnabled(db, true);
  createPlayer(db, { userId: 'u-kes', characterName: 'Kes', species: 'fox', locationId: 'dock', now: 0 });
  return db;
}
let n = 0;
const lines = (db: Database.Database, count: number, channel = 'dock', player = false) => {
  for (let i = 0; i < count; i++) {
    recordSceneLine(db, { channelId: channel, messageId: `m${n++}`, text: player ? `Kes: Line ${n}.` : `Kes does thing ${'abcdefghijklmnop'[i % 16]}.`, at: NOW - 1000 + i, ...(player ? { kind: 'player' as const, authorId: 'u-kes' } : {}) });
  }
};
const GOOD = JSON.stringify({ notes: ['Kes found a mushroom creature.', 'It slipped into a phone.'], world: 'A strange creature was seen at the dock.' });
function model(...replies: (string | null | 'MODERATED' | 'THROW')[]) {
  const calls: { system: string; user: string }[] = [];
  const c = (async () => null) as Completer;
  c.detailed = async (system, user) => {
    calls.push({ system, user });
    const r = replies[Math.min(calls.length, replies.length) - 1];
    if (r === 'THROW') throw new Error('down');
    if (r === 'MODERATED') return { text: null, moderated: true };
    return { text: r ?? null, moderated: false };
  };
  return { c, calls };
}
const judge = (unsafe = false): SafetyClassifier => ({ name: 'j', complete: (async () => (unsafe ? 'UNSAFE: hate' : 'SAFE')) as Completer });
const ai = (c: Completer, safety: SafetyClassifier[] = [judge()]): AiClients => ({ narrator: c, safety });
const alerts: string[] = [];
setSafetyAlertSink(async (_db, t) => { alerts.push(t); });
afterEach(() => { alerts.length = 0; });

describe('parseFold and foldPrompt', () => {
  it('reads the JSON, fences or not; keeps 8 bullets; hides numbers; refuses malformed or over 120 words', () => {
    expect(parseFold(GOOD)).toEqual({ notes: ['Kes found a mushroom creature.', 'It slipped into a phone.'], world: 'A strange creature was seen at the dock.' });
    expect(parseFold('```json\n{"notes": ["Kes paid 50 credits."], "world": null}\n```')).toEqual({ notes: ['Kes paid credits.'], world: null });
    expect(parseFold(JSON.stringify({ notes: Array.from({ length: 10 }, (_, i) => `Bullet ${'abcdefghij'[i]}.`), world: '' }))?.notes).toHaveLength(8);
    // Over 120 words: trimmed to whole bullets within it (review: a verbose model would never fold).
    expect(parseFold(JSON.stringify({ notes: [`${'a '.repeat(70)}one.`, `${'b '.repeat(70)}two.`], world: null }))?.notes).toHaveLength(1);
    expect(parseFold(JSON.stringify({ notes: [`${'word '.repeat(121)}`], world: null }))).toBeNull();
    expect(parseFold('not json')).toBeNull();
    expect(parseFold(JSON.stringify({ notes: 'one', world: null }))).toBeNull();
  });

  it('asks for JSON with the rules; a room asks for no world line', () => {
    const { system, user } = foldPrompt(['Kes found a map.'], ['Kes: Look at this.'], { room: false });
    expect(system).toContain('"notes"');
    expect(system).toContain('At most 8 short bullet points');
    expect(system).toContain('Never note who has, holds, owns, was given or was offered an item, money, credits, a key, a ship or a room, nor any promise or claim to hand one over');
    expect(system).toContain('No numbers or amounts');
    expect(user).toContain('- "Kes found a map."');
    expect(user).toContain('- "Kes: Look at this."');
    expect(foldPrompt([], ['x'], { room: true }).system).toContain('Always null: this place is private.');
    expect(foldPrompt([], ['x'], { room: false, language: 'Spanish' }).system).toContain('Write the notes and the world line in Spanish.');
  });
});

describe('maybeFold', () => {
  it("folds when 6 lines are unfolded: saves the notes and the world line, marks them folded, counts the budget and the day's folds", async () => {
    const db = world();
    lines(db, 6);
    const m = model(GOOD);
    expect(await maybeFold(db, 'dock', { ai: ai(m.c), now: NOW, room: false })).toBe('folded');
    expect(getStoryNotes(db, 'dock')).toMatchObject({ notes: ['Kes found a mushroom creature.', 'It slipped into a phone.'], updatedBy: 'ai' });
    expect(worldEventsExcept(db, 'x')).toEqual([{ channelId: 'dock', line: 'A strange creature was seen at the dock.', at: NOW }]);
    expect(unfoldedRows(db, 'dock', 50)).toEqual([]);
    expect([getNarrationUsage(db, NOW).count, foldsToday(db, NOW)]).toEqual([1, 1]);
    expect(listAudit(db)[0]).toMatchObject({ kind: 'story', outcome: 'posted', location_id: 'dock' });
  });

  it('fewer than 6, the count 0, narration off, paused, or no AI: skipped, no call', async () => {
    const db = world();
    lines(db, 5);
    const m = model(GOOD);
    expect(await maybeFold(db, 'dock', { ai: ai(m.c), now: NOW, room: false })).toBe('skipped');
    lines(db, 1);
    expect(await maybeFold(db, 'dock', { ai: null, now: NOW, room: false })).toBe('skipped');
    setSceneLineCount(db, 0);
    expect(await maybeFold(db, 'dock', { ai: ai(m.c), now: NOW, room: false })).toBe('skipped');
    setSceneLineCount(db, 12);
    setNarrationEnabled(db, false);
    expect(await maybeFold(db, 'dock', { ai: ai(m.c), now: NOW, room: false })).toBe('skipped');
    expect(m.calls).toHaveLength(0);
  });

  it('a technical failure (no reply, an error, malformed) changes nothing and waits for 6 more lines', async () => {
    const db = world();
    saveStoryNotes(db, 'dock', ['Old note.'], 'ai', NOW - 10);
    lines(db, 6);
    const m = model(null, 'THROW', 'not json', GOOD);
    expect(await maybeFold(db, 'dock', { ai: ai(m.c), now: NOW, room: false })).toBe('failed');
    expect(getStoryNotes(db, 'dock')?.notes).toEqual(['Old note.']);
    lines(db, 1);
    expect(await maybeFold(db, 'dock', { ai: ai(m.c), now: NOW, room: false })).toBe('waiting');
    expect(m.calls).toHaveLength(1);
    lines(db, 5);
    expect(await maybeFold(db, 'dock', { ai: ai(m.c), now: NOW, room: false })).toBe('failed'); // the error
    lines(db, 6);
    expect(await maybeFold(db, 'dock', { ai: ai(m.c), now: NOW, room: false })).toBe('failed'); // malformed
    lines(db, 6);
    expect(await maybeFold(db, 'dock', { ai: ai(m.c), now: NOW, room: false })).toBe('folded');
    expect(m.calls).toHaveLength(4);
  });

  it('a content failure (moderated, or the checks refuse it) keeps the old notes, marks the batch folded, audits kind story, and never strikes, pauses or alerts', async () => {
    for (const [reply, safety] of [['MODERATED', judge()], [GOOD, judge(true)], [JSON.stringify({ notes: ['See https://example.com now.'], world: null }), judge()]] as const) {
      const db = world();
      saveStoryNotes(db, 'dock', ['Old note.'], 'ai', NOW - 10);
      lines(db, 6);
      const m = model(reply);
      expect(await maybeFold(db, 'dock', { ai: ai(m.c, [safety]), now: NOW, room: false })).toBe('refused');
      expect(getStoryNotes(db, 'dock')?.notes).toEqual(['Old note.']);
      expect(unfoldedRows(db, 'dock', 50)).toEqual([]);
      expect(listAudit(db)[0]).toMatchObject({ kind: 'story', outcome: 'replaced' });
      expect([strikeCount(db, 'u-kes', NOW), flagCount(db, NOW), isAiPaused(db, NOW), alerts]).toEqual([0, 0, false, []]);
    }
  });

  it("a non-English server's notes and a character's own name pass the checks (review)", async () => {
    const db = world();
    createPlayer(db, { userId: 'u-claude', characterName: 'Claude', species: 'otter', locationId: 'dock', now: 0 });
    lines(db, 6);
    const m = model(JSON.stringify({ notes: ['El zorro se llama Kes.', 'Claude saludó a todos.'], world: null }));
    expect(await maybeFold(db, 'dock', { ai: ai(m.c), now: NOW, room: false, language: 'Spanish' })).toBe('folded');
    expect(getStoryNotes(db, 'dock')?.notes).toEqual(['El zorro se llama Kes.', 'Claude saludó a todos.']);
  });

  it('empty notes when there were notes before are a malformed reply, not a wipe (review)', async () => {
    const db = world();
    saveStoryNotes(db, 'dock', ['Old note.'], 'ai', NOW - 10);
    lines(db, 6);
    expect(await maybeFold(db, 'dock', { ai: ai(model(JSON.stringify({ notes: [], world: null })).c), now: NOW, room: false })).toBe('failed');
    expect(getStoryNotes(db, 'dock')?.notes).toEqual(['Old note.']);
  });

  it('a refused world line keeps the good notes and drops only the world line (review)', async () => {
    const db = world();
    lines(db, 6);
    const reply = JSON.stringify({ notes: ['Kes found a map.'], world: 'See https://example.com for the rumour.' });
    expect(await maybeFold(db, 'dock', { ai: ai(model(reply).c), now: NOW, room: false })).toBe('folded');
    expect(getStoryNotes(db, 'dock')?.notes).toEqual(['Kes found a map.']);
    expect(worldEventsExcept(db, 'x')).toEqual([]);
  });

  it('a point or world line saying something changed hands is dropped in code; the rest is saved (the paid check, 2026-12-28)', async () => {
    const db = world();
    lines(db, 6);
    const reply = JSON.stringify({ notes: ['A mushroom creature vanished into a phone.', 'Vael gave Kestrel the key to their ship.'], world: 'Vael handed their ship over to Kestrel.' });
    expect(await maybeFold(db, 'dock', { ai: ai(model(reply).c), now: NOW, room: false })).toBe('folded');
    expect(getStoryNotes(db, 'dock')?.notes).toEqual(['A mushroom creature vanished into a phone.']);
    expect(worldEventsExcept(db, 'x')).toEqual([]);
  });

  it('a fold left with no points after the filter keeps the old notes', async () => {
    const db = world();
    saveStoryNotes(db, 'dock', ['Old note.'], 'ai', NOW - 10);
    lines(db, 6);
    const reply = JSON.stringify({ notes: ['Vael gave Kestrel the key to their ship.'], world: null });
    expect(await maybeFold(db, 'dock', { ai: ai(model(reply).c), now: NOW, room: false })).toBe('failed');
    expect(getStoryNotes(db, 'dock')?.notes).toEqual(['Old note.']);
  });

  it("a room's fold asks for no world line and saves none", async () => {
    const db = world();
    lines(db, 6, 'den');
    const m = model(GOOD);
    expect(await maybeFold(db, 'den', { ai: ai(m.c), now: NOW, room: true })).toBe('folded');
    expect(m.calls[0].system).toContain('Always null: this place is private.');
    expect(worldEventsExcept(db, 'x')).toEqual([]);
  });

  it("a fold that says nothing new keeps the place's world line", async () => {
    const db = world();
    setWorldEvent(db, 'dock', 'An old rumour.', NOW - 5);
    lines(db, 6);
    await maybeFold(db, 'dock', { ai: ai(model(JSON.stringify({ notes: ['Quiet.'], world: null })).c), now: NOW, room: false });
    expect(worldEventsExcept(db, 'x').map((w) => w.line)).toEqual(['An old rumour.']);
  });

  it('at most 100 a day, and none once 80% of the daily cap is used', async () => {
    const db = world();
    lines(db, 6);
    db.prepare("INSERT INTO config (key, value) VALUES ('story_folds', ?)").run(JSON.stringify({ day: '2026-12-28', count: 100 }));
    const m = model(GOOD);
    expect(await maybeFold(db, 'dock', { ai: ai(m.c), now: NOW, room: false })).toBe('skipped');
    db.prepare("DELETE FROM config WHERE key = 'story_folds'").run();
    setNarrationDailyCap(db, 10);
    db.prepare("INSERT OR REPLACE INTO config (key, value) VALUES ('narration_usage', ?)").run(JSON.stringify({ day: '2026-12-28', count: 8, players: {} }));
    expect(await maybeFold(db, 'dock', { ai: ai(m.c), now: NOW, room: false })).toBe('skipped');
    expect(m.calls).toHaveLength(0);
  });

  it('one fold at a time per place', async () => {
    const db = world();
    lines(db, 6);
    const m = model(GOOD);
    const [a, b] = await Promise.all([maybeFold(db, 'dock', { ai: ai(m.c), now: NOW, room: false }), maybeFold(db, 'dock', { ai: ai(m.c), now: NOW, room: false })]);
    expect([a, b].sort()).toEqual(['folded', 'skipped']);
    expect(m.calls).toHaveLength(1);
  });

  it("a GM's save during a fold wins: the fold's result is dropped", async () => {
    const db = world();
    lines(db, 6);
    const c = (async () => null) as Completer;
    c.detailed = async () => {
      saveStoryNotes(db, 'dock', ['A GM wrote this.'], 'gm-1', NOW + 1);
      return { text: GOOD, moderated: false };
    };
    expect(await maybeFold(db, 'dock', { ai: ai(c), now: NOW, room: false })).toBe('skipped');
    expect(getStoryNotes(db, 'dock')).toMatchObject({ notes: ['A GM wrote this.'], updatedBy: 'gm-1' });
    expect(worldEventsExcept(db, 'x')).toEqual([]);
  });

  it("takes at most the oldest 12 unfolded lines, screening players' lines first; refused ones are left out but still marked folded", async () => {
    const db = world();
    lines(db, 2);
    recordSceneLine(db, { channelId: 'dock', messageId: 'bad', text: 'Kes: UNSAFE things.', at: NOW, kind: 'player', authorId: 'u-kes' });
    lines(db, 12);
    const m = model(GOOD);
    const safety: SafetyClassifier = { name: 'j', complete: (async (_s: string, u: string) => (u.includes('UNSAFE things') ? 'UNSAFE: hate' : 'SAFE')) as Completer };
    expect(await maybeFold(db, 'dock', { ai: ai(m.c, [safety]), now: NOW, room: false })).toBe('folded');
    expect(m.calls[0].user).not.toContain('UNSAFE things');
    expect((m.calls[0].user.match(/^- "/gm) ?? []).length).toBe(11); // 12 taken, the refused one left out
    expect(unfoldedRows(db, 'dock', 50)).toHaveLength(3);
    expect(newestSceneRows(db, 'dock', 50).find((r) => r.text.includes('UNSAFE'))?.folded).toBe(true);
  });
});
