import type { Db } from '../../types.js';
import { getConfig, setConfig } from './config.js';

/**
 * Story memory (2026-12-27): a place's story notes, kept by folding its lines
 * (src/ai/storyFold.ts) or by a GM (`/ai story edit`), and the world events:
 * one line per place, never a private room's. Kept until a GM clears them.
 */

export interface StoryNotes {
  notes: string[];
  updatedAt: number;
  /** 'ai', or the GM's user id. */
  updatedBy: string;
  /** After a fold failed for a technical reason: the newest line then; the next try waits for 6 newer ones. */
  retryAfterLine: number | null;
}

const parseNotes = (text: string): string[] => {
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

export function getStoryNotes(db: Db, channelId: string): StoryNotes | null {
  const r = db.prepare('SELECT notes, updated_at, updated_by, retry_after_line FROM story_notes WHERE channel_id = ?').get(channelId) as
    { notes: string; updated_at: number; updated_by: string; retry_after_line: number | null } | undefined;
  return r ? { notes: parseNotes(r.notes), updatedAt: r.updated_at, updatedBy: r.updated_by, retryAfterLine: r.retry_after_line } : null;
}

export function saveStoryNotes(db: Db, channelId: string, notes: readonly string[], by: string, now: number): void {
  db.prepare(
    `INSERT INTO story_notes (channel_id, notes, updated_at, updated_by, retry_after_line) VALUES (?, ?, ?, ?, NULL)
     ON CONFLICT(channel_id) DO UPDATE SET notes = excluded.notes, updated_at = excluded.updated_at, updated_by = excluded.updated_by, retry_after_line = NULL`,
  ).run(channelId, JSON.stringify(notes), now, by);
}

/** Wait for newer lines before folding again (a technical failure). The notes, if any, stay as they are. */
export function setRetryAfter(db: Db, channelId: string, lineId: number): void {
  db.prepare(
    `INSERT INTO story_notes (channel_id, notes, updated_at, updated_by, retry_after_line) VALUES (?, '[]', 0, 'ai', ?)
     ON CONFLICT(channel_id) DO UPDATE SET retry_after_line = excluded.retry_after_line`,
  ).run(channelId, lineId);
}

/** One place's notes and its world line; or, with none given, every place's. */
export function clearStoryNotes(db: Db, channelId?: string): void {
  db.transaction(() => {
    if (channelId === undefined) {
      db.prepare('DELETE FROM story_notes').run();
      db.prepare('DELETE FROM world_events').run();
    } else {
      db.prepare('DELETE FROM story_notes WHERE channel_id = ?').run(channelId);
      db.prepare('DELETE FROM world_events WHERE channel_id = ?').run(channelId);
    }
  })();
}

/** A place's line in the world events; null removes it. */
export function setWorldEvent(db: Db, channelId: string, line: string | null, now: number): void {
  if (line === null) {
    db.prepare('DELETE FROM world_events WHERE channel_id = ?').run(channelId);
    return;
  }
  db.prepare(
    'INSERT INTO world_events (channel_id, line, at) VALUES (?, ?, ?) ON CONFLICT(channel_id) DO UPDATE SET line = excluded.line, at = excluded.at',
  ).run(channelId, line, now);
}

/** The newest world lines of other places, newest first. */
export function worldEventsExcept(db: Db, channelId: string, max = 8): { channelId: string; line: string; at: number }[] {
  return (db.prepare('SELECT channel_id, line, at FROM world_events WHERE channel_id <> ? ORDER BY at DESC, channel_id LIMIT ?').all(channelId, max) as
    { channel_id: string; line: string; at: number }[]).map((r) => ({ channelId: r.channel_id, line: r.line, at: r.at }));
}

const FOLDS_KEY = 'story_folds';
const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

/** Folds made today (UTC) on this server. */
export function foldsToday(db: Db, now: number): number {
  try {
    const v = JSON.parse(getConfig(db, FOLDS_KEY) ?? '{}') as { day?: string; count?: number };
    return v.day === utcDay(now) && typeof v.count === 'number' ? v.count : 0;
  } catch {
    return 0;
  }
}

export function countFold(db: Db, now: number): void {
  setConfig(db, FOLDS_KEY, JSON.stringify({ day: utcDay(now), count: foldsToday(db, now) + 1 }));
}
