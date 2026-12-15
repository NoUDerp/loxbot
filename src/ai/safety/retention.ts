/**
 * The safety records' retention promises (privacy policy): the AI log and
 * reports go after 30 days, strike and flag times after an hour, and who
 * wrote each character post after 180 days. Pruning on
 * write alone would keep old rows on a quiet server, so this also runs at
 * startup, hourly per server, and before the log is shown.
 */
import { pruneAudit } from '../../db/repositories/aiAudit.js';
import { pruneCharacterPosts } from '../../db/repositories/characterPosts.js';
import type { Db } from '../../types.js';
import { pruneSafetyState } from './strikes.js';

export function pruneSafetyRecords(db: Db, now: number): void {
  pruneAudit(db, now);
  pruneSafetyState(db, now);
  pruneCharacterPosts(db, now);
}
