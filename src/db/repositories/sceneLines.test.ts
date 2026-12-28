import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { pruneSafetyRecords } from '../../ai/safety/retention.js';
import { applySchema } from '../schema.js';
import {
  SCENE_LINES_KEPT, SCENE_LINES_KEPT_MAX, forgetPlayerLines, forgetReportedLine, forgetSceneLine, forgetSceneLines, markFolded,
  newestLineId, newestSceneRows, pruneSceneLines, recordSceneLine, unfoldedRows,
} from './sceneLines.js';

const fresh = () => {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
};
const DAY = 24 * 60 * 60 * 1000;
const texts = (db: Database.Database, channel: string, n = 200) => newestSceneRows(db, channel, n).map((r) => r.text);
const count = (db: Database.Database, channel?: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM scene_lines${channel ? ' WHERE channel_id = ?' : ''}`).get(...(channel ? [channel] : [])) as { n: number }).n;

/** Story memory (2026-12-27): no time limit; lines are kept by count, with their kind and author. */
describe('scene lines', () => {
  it('keeps lines however old: the newest N, oldest first, with their kind and author', () => {
    const db = fresh();
    recordSceneLine(db, { channelId: 'c1', messageId: 'm1', text: 'one', at: 0 });
    recordSceneLine(db, { channelId: 'c1', messageId: 'm2', text: 'Kes: two', at: 10 * DAY, kind: 'player', authorId: 'u-kes' });
    recordSceneLine(db, { channelId: 'c1', messageId: 'm3', text: 'three', at: 20 * DAY });
    recordSceneLine(db, { channelId: 'c2', messageId: 'm4', text: 'elsewhere', at: 20 * DAY });
    expect(texts(db, 'c1', 2)).toEqual(['Kes: two', 'three']);
    expect(newestSceneRows(db, 'c1', 0)).toEqual([]);
    const [player, narration] = newestSceneRows(db, 'c1', 2);
    expect(player).toMatchObject({ kind: 'player', authorId: 'u-kes', screened: null, folded: false, channelId: 'c1' });
    expect(narration).toMatchObject({ kind: 'narration', authorId: null });
  });

  it(`keeps the newest ${SCENE_LINES_KEPT} a channel, and up to ${SCENE_LINES_KEPT_MAX} while unfolded`, () => {
    const db = fresh();
    recordSceneLine(db, { channelId: 'other', messageId: 'o1', text: 'other', at: 0 });
    for (let i = 0; i < 120; i++) recordSceneLine(db, { channelId: 'c1', messageId: `m${i}`, text: `t${i}`, at: i });
    expect(count(db, 'c1')).toBe(100);
    expect(texts(db, 'c1', 1)).toEqual(['t119']);
    markFolded(db, newestSceneRows(db, 'c1', 200).map((r) => r.id));
    recordSceneLine(db, { channelId: 'c1', messageId: 'm-last', text: 'last', at: 200 });
    expect(count(db, 'c1')).toBe(50);
    expect(texts(db, 'c1', 1)).toEqual(['last']);
    expect(count(db, 'other')).toBe(1);
  });

  it('the sweep prunes every channel by count, never by age', () => {
    const db = fresh();
    for (let i = 0; i < 60; i++) recordSceneLine(db, { channelId: 'c1', messageId: `m${i}`, text: `t${i}`, at: i });
    markFolded(db, newestSceneRows(db, 'c1', 200).map((r) => r.id));
    recordSceneLine(db, { channelId: 'c2', messageId: 'old', text: 'a year old', at: 0 });
    expect(pruneSceneLines(db)).toBe(10);
    pruneSafetyRecords(db, 400 * DAY);
    expect([count(db, 'c1'), count(db, 'c2')]).toEqual([50, 1]);
  });

  it("forgets a player's own lines, never the narration", () => {
    const db = fresh();
    recordSceneLine(db, { channelId: 'c1', messageId: 'm1', text: 'Kes: hi', at: 1, kind: 'player', authorId: 'u-kes' });
    recordSceneLine(db, { channelId: 'c1', messageId: 'm2', text: 'Kes waves.', at: 2 });
    recordSceneLine(db, { channelId: 'c1', messageId: 'm3', text: 'Vael: hey', at: 3, kind: 'player', authorId: 'u-vael' });
    forgetPlayerLines(db, 'u-kes');
    expect(texts(db, 'c1')).toEqual(['Kes waves.', 'Vael: hey']);
  });

  it('forgetReportedLine says where the line was and whether it was folded', () => {
    const db = fresh();
    recordSceneLine(db, { channelId: 'c1', messageId: 'm1', text: 'a', at: 1 });
    recordSceneLine(db, { channelId: 'c1', messageId: 'm2', text: 'b', at: 2 });
    markFolded(db, [newestSceneRows(db, 'c1', 2)[0].id]);
    expect(forgetReportedLine(db, 'm1')).toEqual({ channelId: 'c1', folded: true });
    expect(forgetReportedLine(db, 'm2')).toEqual({ channelId: 'c1', folded: false });
    expect(forgetReportedLine(db, 'unknown')).toBeNull();
    expect(count(db)).toBe(0);
  });

  it('newestLineId and unfoldedRows (oldest first, at most the limit)', () => {
    const db = fresh();
    expect(newestLineId(db, 'c1')).toBe(0);
    for (const i of [1, 2, 3, 4]) recordSceneLine(db, { channelId: 'c1', messageId: `m${i}`, text: `t${i}`, at: i });
    const rows = newestSceneRows(db, 'c1', 4);
    markFolded(db, [rows[0].id]);
    expect(unfoldedRows(db, 'c1', 2).map((r) => r.text)).toEqual(['t2', 't3']);
    expect(newestLineId(db, 'c1')).toBe(rows[3].id);
  });

  it('forgets a line by its message, one or many; records a message once', () => {
    const db = fresh();
    for (const id of ['m1', 'm2', 'm3']) recordSceneLine(db, { channelId: 'c1', messageId: id, text: id, at: 100 });
    forgetSceneLine(db, 'm2');
    expect(texts(db, 'c1')).toEqual(['m1', 'm3']);
    forgetSceneLines(db, ['m1', 'm3', 'unknown']);
    expect(texts(db, 'c1')).toEqual([]);
    forgetSceneLines(db, []);
    recordSceneLine(db, { channelId: 'c1', messageId: 'm1', text: 'first', at: 100 });
    recordSceneLine(db, { channelId: 'c1', messageId: 'm1', text: 'edited', at: 150 });
    expect(texts(db, 'c1')).toEqual(['edited']);
  });

  it('an older database gains the new columns; its lines read as narration, unfolded', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE scene_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, channel_id TEXT NOT NULL, message_id TEXT NOT NULL UNIQUE, text TEXT NOT NULL, at INTEGER NOT NULL)');
    db.prepare("INSERT INTO scene_lines (channel_id, message_id, text, at) VALUES ('c1', 'm1', 'old line', 5)").run();
    applySchema(db);
    expect(newestSceneRows(db, 'c1', 5)).toMatchObject([{ text: 'old line', kind: 'narration', authorId: null, screened: null, folded: false }]);
  });
});
