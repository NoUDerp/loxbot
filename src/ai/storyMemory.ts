import { getPlayer, listActivePlayersAt } from '../db/repositories/players.js';
import { getRoom } from '../db/repositories/rooms.js';
import { newestSceneRows, setScreened, type SceneRow } from '../db/repositories/sceneLines.js';
import { currentRoom } from '../world/roomPresence.js';
import { getStoryNotes, worldEventsExcept } from '../db/repositories/storyNotes.js';
import type { Db } from '../types.js';
import { getSceneLineCount, isAiBlocked } from './narration.js';
import { profileTextProblem } from './safety/blocklist.js';
import { forPrompt, handoverClaim, promptFilter } from './recentLines.js';
import { classify, type SafetyClassifier } from './safety/classifier.js';

/**
 * Story memory (2026-12-27; docs/specs/2026-12-27-story-memory-design.md):
 * what a prompt is given from a place, with no time limit. Its recent lines
 * (the bot's narration and players' reposted posts), its story notes, and the
 * world events from other places (a private room gets them too: rumours come
 * in; nothing goes out, for a room never writes one). Everything is filtered when used (`promptFilter`), with
 * numbers hidden; a player's line is screened by the input classifiers the
 * first time it would reach a prompt, and a refused or unchecked one is never
 * used — no strike, no alert: it is ordinary chat.
 */

export interface Memory {
  /** The newest usable lines, oldest first. */
  lines: string[];
  /** The bot's own lines among them: what the repeat checks compare with. */
  narration: string[];
  /** The place's usable story notes. */
  notes: string[];
  /** Other places' usable world lines, newest first. */
  world: string[];
}

export const EMPTY_MEMORY: Memory = Object.freeze({ lines: [], narration: [], notes: [], world: [] }) as unknown as Memory;

/** Rows read beyond the count, so dropped lines leave room for older clean ones. */
const READ_AHEAD = 8;
/** Players' lines screened in one go, at most. */
const SCREEN_MAX = 20;
export const NOTES_MAX_WORDS = 120;
export const WORLD_MAX_WORDS = 150;

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** Whole items, in order, within a word budget. */
function withinWords(items: string[], max: number): string[] {
  const out: string[] = [];
  let used = 0;
  for (const item of items) {
    used += wordCount(item);
    if (used > max) break;
    out.push(item);
  }
  return out;
}

/** Screen players' lines not yet screened, newest first, at most `SCREEN_MAX`; store each verdict. */
export async function screenPlayers(db: Db, rows: SceneRow[], classifiers: SafetyClassifier[]): Promise<void> {
  const pending = rows.filter((r) => r.kind === 'player' && r.screened === null).slice(-SCREEN_MAX);
  await Promise.all(pending.map(async (r) => {
    try {
      const judged = await classify(classifiers, r.text, 'input');
      const verdict = judged.verdicts.some((v) => v.verdict === 'unsafe') ? 'refused' : judged.ok ? 'ok' : null;
      if (verdict) {
        setScreened(db, r.id, verdict);
        r.screened = verdict;
      }
    } catch (err) {
      console.warn('A scene line was not screened:', err);
    }
  }));
}

export async function memoryFor(
  db: Db,
  place: { channelId: string; room: boolean },
  classifiers: SafetyClassifier[],
  now: number,
  opts: { lines?: number } = {},
): Promise<Memory> {
  void now;
  try {
    const setting = getSceneLineCount(db);
    if (setting === 0) return EMPTY_MEMORY;
    const n = opts.lines ?? setting;
    const ok = promptFilter(db);
    const rows = newestSceneRows(db, place.channelId, n + READ_AHEAD);
    await screenPlayers(db, rows, classifiers);
    const usable = rows
      .filter((r) => r.kind === 'narration' || r.screened === 'ok')
      .filter((r) => ok(r.text))
      .slice(-n);
    // The narrator's own notes pass the handover filter when used too (notes from before it); a GM's are theirs.
    const saved = getStoryNotes(db, place.channelId);
    const mine = saved?.updatedBy === 'ai';
    const notes = withinWords((saved?.notes ?? []).filter((n) => ok(n) && !(mine && handoverClaim(n))).map(forPrompt), NOTES_MAX_WORDS);
    // A private room gets the world events too (spec §3: rumours come in); it never writes one (the fold).
    const world = withinWords(worldEventsExcept(db, place.channelId).map((w) => w.line).filter(ok).map(forPrompt), WORLD_MAX_WORDS);
    return {
      lines: usable.map((r) => forPrompt(r.text)),
      narration: usable.filter((r) => r.kind === 'narration').map((r) => forPrompt(r.text)),
      notes,
      world,
    };
  } catch (err) {
    console.warn('Story memory not read:', err);
    return EMPTY_MEMORY;
  }
}

/**
 * Who is really here (story memory, 2026-12-27: the absent character): the active characters at the place, in that
 * room when the channel is a room's thread, else in its main area. Sorted by name.
 */
export function presentNames(db: Db, locationId: string, sceneChannel?: string, alsoIds: readonly string[] = []): string[] {
  const area = sceneChannel && getRoom(db, sceneChannel) ? sceneChannel : null;
  const here = listActivePlayersAt(db, locationId).filter((p) => (currentRoom(db, p.user_id)?.thread_id ?? null) === area).map((p) => p.user_id);
  // The event's own characters count as here (review: a departing character has already moved). Never an AI-blocked
  // player's character, nor a name on the blocklist: a blocked name never goes to a model.
  const names = [...new Set([...here, ...alsoIds])]
    .filter((id) => !isAiBlocked(db, id))
    .map((id) => getPlayer(db, id)?.character_name)
    .filter((n): n is string => !!n?.trim() && !profileTextProblem(db, n));
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}
