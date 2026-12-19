import { getPlayer } from '../db/repositories/players.js';
import { recentSceneLines } from '../db/repositories/sceneLines.js';
import type { Db } from '../types.js';
import { getAiBlockedPlayers, getSceneLineCount } from './narration.js';
import { profileTextProblem } from './safety/blocklist.js';

/**
 * The scene so far (2026-12-19): the lines the narrator is given from the
 * place it narrates, and the check that its new line doesn't repeat them.
 * See docs/plans/2026-12-19-scene-so-far.md.
 */

export const SCENE_LINE_MAX_CHARS = 400;
/** `/do` narration asks for detail only where the earlier lines haven't given it (task 8; the paid check decides). */
export const FRESH_DETAIL_DEFAULT = true;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const namedIn = (text: string, name: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, 'iu').test(text);

function clip(line: string): string {
  if (line.length <= SCENE_LINE_MAX_CHARS) return line;
  const cut = line.slice(0, SCENE_LINE_MAX_CHARS - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '')}…`;
}

/**
 * A place's earlier lines for the narrator, oldest first: as many as the
 * server's setting allows (0: none) from the last two hours, checked again
 * now, since the promises that a blocked word or player never reaches the AI
 * predate this. A line that now hits a blocked word (built-in or the
 * server's) or names the character of a player who is now AI-blocked is left
 * out; each is clipped to 400 characters.
 */
export function recentLinesFor(db: Db, channelId: string, now: number): string[] {
  const n = getSceneLineCount(db);
  if (n === 0) return [];
  const blocked = getAiBlockedPlayers(db).flatMap((id) => getPlayer(db, id)?.character_name ?? []);
  return recentSceneLines(db, channelId, now, n)
    .filter((line) => !profileTextProblem(db, line) && !blocked.some((name) => namedIn(line, name)))
    .map(clip);
}

/** A place's own names, to leave out of the repeat check: its slug, the slug as words, and the planet. */
export function placeNames(setting: { place?: string; planet?: string }): string[] {
  const { place, planet } = setting;
  const asWords = place?.replace(/[-_]+/g, ' ');
  return [...new Set([place, asWords, planet].filter((n): n is string => !!n?.trim()))];
}

/** Common English words that don't make a phrase distinctive (words of 3+ letters; shorter ones never count). */
const COMMON = new Set(`the and but for nor yet was are were has had have his her hers him its she they them their theirs
their there then than that this these those with from into onto upon over under about after before again also any
all each every some such only just very more most much many still back down once off out own too now how who whom
what when where which while why will would could should can may might must not one two you your our ours ourselves
himself herself itself themselves through across around toward towards against between beside among within without
like near far here been being does did doing done got get gets goes went come came comes say says said look looks
looking`.split(/\s+/));

/** Scripts written without spaces between words: no word runs to compare. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** A private-use character standing for a removed name: no run crosses it. */
const HOLE = '\uE000';

interface Word { raw: string; key: string }

/** The words of a text, with every required string (names, items) made a hole no run can cross. */
function words(text: string, keep: readonly string[]): Word[] {
  let t = text;
  for (const k of [...keep].sort((a, b) => b.length - a.length)) {
    if (k.trim()) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(k)}(?![\\p{L}\\p{N}])`, 'giu'), ` ${HOLE} `);
  }
  return (t.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|\uE000/gu) ?? []).map((raw) => ({ raw, key: raw.toLowerCase() }));
}

const distinctive = (w: Word) => w.key !== HOLE && w.key.length >= 3 && !COMMON.has(w.key);

/**
 * The words of a new line that repeat an earlier line here, or null: a run of
 * 5 or more words in a row shared with one of them, at least 3 of them
 * distinctive (3+ letters, not common words); or the same first 4 words, at
 * least 2 distinctive and none a name. Names and required strings never count.
 * Lines in a script written without spaces are not compared.
 */
export function repeatedPhrase(line: string, earlier: readonly string[], keep: readonly string[]): string | null {
  if (earlier.length === 0 || UNSPACED.test(line)) return null;
  const mine = words(line, keep);
  const opening = mine.slice(0, 4);
  const others = earlier.map((other) => words(other, keep));
  // A shared run first (the longer, clearer phrase to name in the rewrite note), then a shared opening.
  for (const theirs of others) {
    for (let i = 0; i < mine.length; i++) {
      for (let j = 0; j < theirs.length; j++) {
        // Only the start of a shared run: the words before differ.
        if (mine[i]!.key === HOLE || mine[i]!.key !== theirs[j]!.key) continue;
        if (i > 0 && j > 0 && mine[i - 1]!.key === theirs[j - 1]!.key && mine[i - 1]!.key !== HOLE) continue;
        let len = 0;
        while (i + len < mine.length && j + len < theirs.length && mine[i + len]!.key !== HOLE && mine[i + len]!.key === theirs[j + len]!.key) len++;
        const run = mine.slice(i, i + len);
        if (len >= 5 && run.filter(distinctive).length >= 3) return run.map((w) => w.raw).join(' ');
      }
    }
  }
  const sameOpening = opening.length === 4 && opening.filter(distinctive).length >= 2
    && others.some((theirs) => opening.every((w, i) => w.key !== HOLE && w.key === theirs[i]?.key));
  return sameOpening ? opening.map((w) => w.raw).join(' ') : null;
}
