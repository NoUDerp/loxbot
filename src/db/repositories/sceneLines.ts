import type { Db } from '../../types.js';

/**
 * The scene so far (2026-12-19), with story memory (2026-12-27): the lines of
 * a place, so the narrator can carry on from them. The bot's narration
 * (recorded when posted, by `sendNarration`) and, since 2026-12-27, players'
 * posts reposted as their character. Forgotten when the message is deleted or
 * reported, and a player's own when they start over or leave. No time limit
 * (the user: "a timed limit is a bad idea as this game is played
 * inconsistently in time"): the newest 50 a place are kept, and up to 100 while
 * some aren't folded into the place's story notes yet.
 */

export const SCENE_LINES_KEPT = 50;
export const SCENE_LINES_KEPT_MAX = 100;
/** Longer text is clipped when stored (a narration line is at most about 500 characters). */
const MAX_STORED = 1000;

export type SceneLineKind = 'narration' | 'player';

export interface SceneLineEntry {
  channelId: string;
  messageId: string;
  text: string;
  at: number;
  /** Default 'narration'. */
  kind?: SceneLineKind;
  /** A player's line: whose. */
  authorId?: string;
}

export interface SceneRow {
  id: number;
  channelId: string;
  text: string;
  at: number;
  kind: SceneLineKind;
  authorId: string | null;
  /** A player's line, once screened before its first use in a prompt. */
  screened: 'ok' | 'refused' | null;
  folded: boolean;
}

interface Raw { id: number; channel_id: string; text: string; at: number; kind: string; author_id: string | null; screened: string | null; folded: number }
const COLS = 'id, channel_id, text, at, kind, author_id, screened, folded';
const row = (r: Raw): SceneRow => ({
  id: r.id,
  channelId: r.channel_id,
  text: r.text,
  at: r.at,
  kind: r.kind === 'player' ? 'player' : 'narration',
  authorId: r.author_id,
  screened: r.screened === 'ok' || r.screened === 'refused' ? r.screened : null,
  folded: r.folded === 1,
});

export function recordSceneLine(db: Db, e: SceneLineEntry): void {
  db.prepare('INSERT OR REPLACE INTO scene_lines (channel_id, message_id, text, at, kind, author_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(e.channelId, e.messageId, e.text.slice(0, MAX_STORED), e.at, e.kind ?? 'narration', e.authorId ?? null);
  pruneSceneLines(db, e.channelId);
}

/** A place's newest `limit` lines, oldest first, however old. */
export function newestSceneRows(db: Db, channelId: string, limit: number): SceneRow[] {
  if (limit <= 0) return [];
  return (db.prepare(`SELECT ${COLS} FROM scene_lines WHERE channel_id = ? ORDER BY id DESC LIMIT ?`).all(channelId, limit) as Raw[])
    .map(row).reverse();
}

/** A place's oldest `limit` lines not yet folded into its story notes, oldest first. */
export function unfoldedRows(db: Db, channelId: string, limit: number): SceneRow[] {
  return (db.prepare(`SELECT ${COLS} FROM scene_lines WHERE channel_id = ? AND folded = 0 ORDER BY id LIMIT ?`).all(channelId, limit) as Raw[]).map(row);
}

export function markFolded(db: Db, ids: readonly number[]): void {
  const mark = db.prepare('UPDATE scene_lines SET folded = 1 WHERE id = ?');
  db.transaction(() => { for (const id of ids) mark.run(id); })();
}

/** Every line of a place unfolded again: after its notes are cleared, the next fold builds from the lines left. */
export function unfoldChannel(db: Db, channelId: string): void {
  db.prepare('UPDATE scene_lines SET folded = 0 WHERE channel_id = ?').run(channelId);
}

/** An edited post: its line takes the new text and is screened again before its next use. */
export function reviseSceneLine(db: Db, messageId: string, text: string): void {
  db.prepare('UPDATE scene_lines SET text = ?, screened = NULL WHERE message_id = ?').run(text.slice(0, MAX_STORED), messageId);
}

/** A line's text, or null. */
export function sceneLineText(db: Db, messageId: string): string | null {
  return (db.prepare('SELECT text FROM scene_lines WHERE message_id = ?').get(messageId) as { text: string } | undefined)?.text ?? null;
}

export function setScreened(db: Db, id: number, verdict: 'ok' | 'refused'): void {
  db.prepare('UPDATE scene_lines SET screened = ? WHERE id = ?').run(verdict, id);
}

/** The id of a place's newest line, or 0. */
export function newestLineId(db: Db, channelId: string): number {
  return (db.prepare('SELECT coalesce(max(id), 0) AS n FROM scene_lines WHERE channel_id = ?').get(channelId) as { n: number }).n;
}

export function forgetSceneLine(db: Db, messageId: string): void {
  db.prepare('DELETE FROM scene_lines WHERE message_id = ?').run(messageId);
}

export function forgetSceneLines(db: Db, messageIds: readonly string[]): void {
  const del = db.prepare('DELETE FROM scene_lines WHERE message_id = ?');
  db.transaction(() => { for (const id of messageIds) del.run(id); })();
}

/** A reported line goes: where it was, and whether it was already folded into the notes (null: not a line). */
export function forgetReportedLine(db: Db, messageId: string): { channelId: string; folded: boolean } | null {
  const r = db.prepare('SELECT channel_id, folded FROM scene_lines WHERE message_id = ?').get(messageId) as { channel_id: string; folded: number } | undefined;
  if (!r) return null;
  forgetSceneLine(db, messageId);
  return { channelId: r.channel_id, folded: r.folded === 1 };
}

/** A player's own lines go (they started over or left); the narration stays. */
export function forgetPlayerLines(db: Db, userId: string): void {
  db.prepare("DELETE FROM scene_lines WHERE kind = 'player' AND author_id = ?").run(userId);
}

/**
 * Keep the newest 50 lines of a channel (every channel when none is given), and older unfolded ones up to 100 in
 * all. Never by age. How many went.
 */
export function pruneSceneLines(db: Db, channelId?: string): number {
  const channels = channelId !== undefined ? [channelId]
    : (db.prepare('SELECT DISTINCT channel_id AS c FROM scene_lines').all() as { c: string }[]).map((r) => r.c);
  let gone = 0;
  for (const c of channels) {
    // Past the newest 50, only unfolded lines stay; past the newest 100, none.
    gone += db.prepare(
      `DELETE FROM scene_lines WHERE channel_id = ? AND id NOT IN (SELECT id FROM scene_lines WHERE channel_id = ? ORDER BY id DESC LIMIT ?)
       AND (folded = 1 OR id NOT IN (SELECT id FROM scene_lines WHERE channel_id = ? ORDER BY id DESC LIMIT ?))`,
    ).run(c, c, SCENE_LINES_KEPT, c, SCENE_LINES_KEPT_MAX).changes;
  }
  return gone;
}
