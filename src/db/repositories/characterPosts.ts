import type { Db } from '../../types.js';

/**
 * Who wrote each character post (a message the bot reposted under a
 * character's name): for "Who posted this?", edits, deletes and 🚩 reports.
 * Only the mapping is kept, never the text, and only for 180 days.
 */
export const CHARACTER_POST_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

export interface CharacterPost {
  messageId: string;
  userId: string;
  channelId: string;
  at: number;
}

export function recordCharacterPost(db: Db, p: CharacterPost): void {
  db.prepare('INSERT OR REPLACE INTO character_posts (message_id, user_id, channel_id, at) VALUES (?, ?, ?, ?)')
    .run(p.messageId, p.userId, p.channelId, p.at);
}

export function findCharacterPost(db: Db, messageId: string): CharacterPost | undefined {
  const row = db.prepare('SELECT message_id, user_id, channel_id, at FROM character_posts WHERE message_id = ?').get(messageId) as
    | { message_id: string; user_id: string; channel_id: string; at: number }
    | undefined;
  return row && { messageId: row.message_id, userId: row.user_id, channelId: row.channel_id, at: row.at };
}

/** A player's latest posts in one channel (or thread), newest first: for `/edit` (2026-12-17). */
export function latestCharacterPosts(db: Db, userId: string, channelId: string, limit: number): CharacterPost[] {
  const rows = db.prepare(
    'SELECT message_id, user_id, channel_id, at FROM character_posts WHERE user_id = ? AND channel_id = ? ORDER BY at DESC, rowid DESC LIMIT ?',
  ).all(userId, channelId, limit) as { message_id: string; user_id: string; channel_id: string; at: number }[];
  return rows.map((r) => ({ messageId: r.message_id, userId: r.user_id, channelId: r.channel_id, at: r.at }));
}

export function forgetCharacterPost(db: Db, messageId: string): void {
  db.prepare('DELETE FROM character_posts WHERE message_id = ?').run(messageId);
}

/** Delete posts older than the retention period; returns how many went. */
export function pruneCharacterPosts(db: Db, now: number): number {
  return db.prepare('DELETE FROM character_posts WHERE at < ?').run(now - CHARACTER_POST_RETENTION_MS).changes;
}
