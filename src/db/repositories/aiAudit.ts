import { unescapeMarkdown } from '../../lib/plainName.js';
import type { Db } from '../../types.js';

/**
 * The AI audit trail: every AI exchange on this server — who caused it, what
 * went in, what came back, what the safety pass said, and whether it was
 * posted. Kept 30 days for moderation only (the evidence if anything is ever
 * reported); older rows are deleted on every write.
 */

export const AUDIT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** What an AI exchange was for. */
export type AuditKind = 'narration' | 'do' | 'report' | 'lore' | 'profile' | 'voice' | 'story';
/**
 * posted: shown as written · replaced: the static line went out instead ·
 * blocked: a safety check stopped it, nothing AI-written was shown · private: a
 * `/do` with no AI-written public line (a look, a move, a question, a refusal) ·
 * reported: a player flagged a message.
 */
export type AuditOutcome = 'posted' | 'replaced' | 'blocked' | 'private' | 'reported' | 'saved' | 'cleared';

export interface AuditEntry {
  at: number;
  kind: AuditKind;
  userId?: string | null;
  locationId?: string | null;
  /** What went in: the game line, or what the player typed. */
  input?: string | null;
  /** What the model wrote, as written (kept even when not posted). */
  output?: string | null;
  /** The safety verdict and anything else worth keeping, as JSON. */
  verdict?: unknown;
  outcome: AuditOutcome;
  messageId?: string | null;
}

export interface AuditRow {
  id: number;
  at: number;
  kind: AuditKind;
  user_id: string | null;
  location_id: string | null;
  input: string | null;
  output: string | null;
  verdict: string | null;
  outcome: AuditOutcome;
  message_id: string | null;
}

const MAX_TEXT = 2000;
const clip = (s: string | null | undefined) => (s == null ? null : s.slice(0, MAX_TEXT));

export function recordAudit(db: Db, e: AuditEntry): number {
  db.prepare('DELETE FROM ai_audit WHERE at < ?').run(e.at - AUDIT_RETENTION_MS);
  const res = db.prepare(
    `INSERT INTO ai_audit (at, kind, user_id, location_id, input, output, verdict, outcome, message_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    e.at, e.kind, e.userId ?? null, e.locationId ?? null, clip(e.input), clip(e.output),
    e.verdict === undefined ? null : JSON.stringify(e.verdict), e.outcome, e.messageId ?? null,
  );
  return Number(res.lastInsertRowid);
}

/** Newest first, optionally for one player. */
/** Delete rows past the retention window (also done on every insert, at startup and hourly). */
export function pruneAudit(db: Db, now: number): number {
  return db.prepare('DELETE FROM ai_audit WHERE at < ?').run(now - AUDIT_RETENTION_MS).changes;
}

export function listAudit(db: Db, opts: { userId?: string; limit?: number } = {}): AuditRow[] {
  const limit = Math.max(1, Math.min(opts.limit ?? 10, 50));
  return (opts.userId
    ? db.prepare('SELECT * FROM ai_audit WHERE user_id = ? ORDER BY at DESC, id DESC LIMIT ?').all(opts.userId, limit)
    : db.prepare('SELECT * FROM ai_audit ORDER BY at DESC, id DESC LIMIT ?').all(limit)) as AuditRow[];
}

/** The most recent posted AI text that appears in a message, if any (to tell whether a reported message was AI-written). */
export function findPostedInMessage(db: Db, content: string, since: number): AuditRow | undefined {
  const rows = db.prepare(
    "SELECT * FROM ai_audit WHERE outcome = 'posted' AND at >= ? AND output IS NOT NULL ORDER BY at DESC LIMIT 500",
  ).all(since) as AuditRow[];
  // Names in a posted line are escaped; the narrator wrote them as typed (review, 2026-12-30).
  const shown = unescapeMarkdown(content);
  return rows.find((r) => r.output && (content.includes(r.output) || shown.includes(unescapeMarkdown(r.output))));
}
