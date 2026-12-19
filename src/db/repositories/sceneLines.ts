import type { Db } from '../../types.js';

/**
 * The scene so far (2026-12-19): narration lines the bot posted in a place,
 * AI-written or plain, so the narrator's next line there can carry on from
 * them instead of repeating them. Recorded when a line is actually posted
 * (`sendNarration`), forgotten when its message is deleted or reported, and
 * kept a day; the narrator is given only the last two hours.
 */

export const SCENE_LINE_RETENTION_MS = 24 * 60 * 60 * 1000;
export const SCENE_WINDOW_MS = 2 * 60 * 60 * 1000;
/** Longer text is clipped when stored (a narration line is at most about 500 characters). */
const MAX_STORED = 1000;

export interface SceneLineEntry {
  channelId: string;
  messageId: string;
  text: string;
  at: number;
}

export function recordSceneLine(db: Db, e: SceneLineEntry): void {
  pruneSceneLines(db, e.at);
  db.prepare('INSERT OR REPLACE INTO scene_lines (channel_id, message_id, text, at) VALUES (?, ?, ?, ?)')
    .run(e.channelId, e.messageId, e.text.slice(0, MAX_STORED), e.at);
}

/**
 * A place's newest `limit` lines from the last two hours, oldest first. No upper bound: a `/do` keeps the time
 * it started, and a line posted while it waited for a 👍 is part of the scene too (review, 2026-12-19).
 */
export function recentSceneLines(db: Db, channelId: string, now: number, limit: number): string[] {
  if (limit <= 0) return [];
  const rows = db.prepare(
    'SELECT text FROM scene_lines WHERE channel_id = ? AND at >= ? ORDER BY at DESC, id DESC LIMIT ?',
  ).all(channelId, now - SCENE_WINDOW_MS, limit) as { text: string }[];
  return rows.map((r) => r.text).reverse();
}

export function forgetSceneLine(db: Db, messageId: string): void {
  db.prepare('DELETE FROM scene_lines WHERE message_id = ?').run(messageId);
}

export function forgetSceneLines(db: Db, messageIds: readonly string[]): void {
  const del = db.prepare('DELETE FROM scene_lines WHERE message_id = ?');
  db.transaction(() => { for (const id of messageIds) del.run(id); })();
}

/** Delete lines over a day old; returns how many went. */
export function pruneSceneLines(db: Db, now: number): number {
  return db.prepare('DELETE FROM scene_lines WHERE at < ?').run(now - SCENE_LINE_RETENTION_MS).changes;
}
