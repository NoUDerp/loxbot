import type { Db } from '../types.js';
import { getAiBlockedPlayers } from './narration.js';
import { plainName } from '../lib/plainName.js';
import { isYoung } from './profile.js';
import { profileTextProblem } from './safety/blocklist.js';
import { romanceWord } from './young.js';

/**
 * The scene so far (2026-12-19): the lines the narrator is given from the
 * place it narrates, and the check that its new line doesn't repeat them.
 * See docs/plans/2026-12-19-scene-so-far.md.
 */

export const SCENE_LINE_MAX_CHARS = 400;
/**
 * `/do` narration asks for detail only where the earlier lines haven't given it (task 8): off. In the paid check
 * (2026-12-19, docs/evals/2026-12-19-scene-so-far.md) it did worse than the earlier lines alone: 3 repeating lines
 * in 26 against 1 in 25, 4 air openings against 2, 1.88 mentions of looks a line against 1.24.
 */
export const FRESH_DETAIL_DEFAULT = false;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const namedIn = (text: string, name: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, 'iu').test(text);

function clip(line: string): string {
  if (line.length <= SCENE_LINE_MAX_CHARS) return line;
  const cut = line.slice(0, SCENE_LINE_MAX_CHARS - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '')}…`;
}

/** Every character's name, for the repeat check to leave out: names are never a repeated phrase. */
export function characterNames(db: Db): string[] {
  return (db.prepare('SELECT character_name AS name FROM players').all() as { name: string | null }[])
    .flatMap((r) => (r.name?.trim() ? [r.name] : []));
}

/**
 * A name and, for a name of several words, each word of 3+ letters that isn't a common word ("Kael" for "Kael
 * Voss"; "Mara" and "Red", never "the", for "Mara the Red": a common word would drop every line — review, 2026-12-19).
 */
const nameForms = (name: string) => {
  const parts = name.split(/\s+/).filter((p) => p.length >= 3 && !COMMON.has(p.toLowerCase()));
  return name.includes(' ') ? [name, ...parts] : [name];
};

/**
 * Whether a line, note or world line may go into a prompt now (story memory, 2026-12-27; the scene so far's
 * filters, 2026-12-19): not with a blocked word (built-in or the server's); not naming the character of a player
 * who is now AI-blocked (the whole name, or any word of it); not with romance naming a character whose profile now
 * says they are under 18. Checked as stored and as the narrator would see it: a digit inside a blocked word or name
 * ("grim7tune") is gone once the numbers are hidden (review, 2026-12-19).
 */
export function promptFilter(db: Db): (text: string) => boolean {
  const players = db.prepare('SELECT user_id AS id, character_name AS name FROM players').all() as { id: string; name: string | null }[];
  const blockedIds = new Set(getAiBlockedPlayers(db));
  // As typed and as the game's own lines write it, escaped (review, 2026-12-28: a card's "Mar\\*row").
  const forms = (name: string) => [...new Set([...nameForms(name), ...nameForms(plainName(name))])];
  const blocked = players.filter((p) => blockedIds.has(p.id) && p.name?.trim()).flatMap((p) => forms(p.name!));
  const youngIn = (line: string) => romanceWord(line) !== null
    && players.some((p) => !!p.name?.trim() && forms(p.name).some((f) => namedIn(line, f)) && isYoung(db, p.id));
  const clean = (line: string) => !profileTextProblem(db, line) && !blocked.some((name) => namedIn(line, name)) && !youngIn(line);
  return (text) => clean(text) && clean(hideNumbers(text));
}

/** A line as a prompt shows it: numbers hidden, clipped to 400 characters. */
export const forPrompt = (line: string): string => clip(hideNumbers(line));

/**
 * A line with its numbers taken out, with the space before each ("pad 3 and" → "pad and", "1,500 credits" →
 * "credits"). The narration's number check allows only the event's numbers, and a narrator shown "pad 3" carried
 * it on: 9 lines in 180 came out plain in the paid check (2026-12-19). Hidden, not allowed: a number in an earlier
 * line may be an amount someone planted. Any script's digits, and ½ or ² (the check reads them as numbers too).
 */
export function hideNumbers(line: string): string {
  return line.replace(/\s?[\p{Nd}\p{No}]+(?:[,.\u066C\u00A0\u202F][\p{Nd}\p{No}]+)*/gu, '').trim();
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
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;
/** Mostly such a script (a name like "Mei 梅" in an English line doesn't count). */
const mostlyUnspaced = (text: string) => {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  return letters > 0 && (text.match(UNSPACED)?.length ?? 0) / letters > 0.3;
};
/** A private-use character standing for a removed name: no run crosses it. */
const HOLE = '\uE000';

interface Word { raw: string; key: string }

/** The words of a text, with every required string (names, items) made a hole no run can cross. */
function words(text: string, keep: readonly string[]): Word[] {
  let t = text;
  for (const k of [...keep].sort((a, b) => b.length - a.length)) {
    // A possessive goes with the name ("Kestrel's scar"), or its "s" would be left as a word.
    if (k.trim()) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(k)}(?:['’]s)?(?![\\p{L}\\p{N}])`, 'giu'), ` ${HOLE} `);
  }
  // Accent marks are part of a word (Hindi's vowel signs); curly and straight apostrophes are the same.
  return (t.match(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*|\uE000/gu) ?? [])
    .map((raw) => ({ raw, key: raw.toLowerCase().replace(/’/g, "'") }));
}

/**
 * The words of a new line that repeat an earlier line here, or null: a run of
 * 5 or more words in a row shared with one of them, at least 3 of them
 * distinctive; or the same first 4 words, at least 2 distinctive and none a
 * name. Distinctive: 3+ letters, not a common word, and not a word of `given`,
 * the event's own words — an event told again in the same words is the same
 * facts, not a repeat (review, 2026-12-19: "bets 50 credits on dice and wins").
 * Names and required strings (`keep`) never count. Lines mostly in a script
 * written without spaces are not compared.
 */
export function repeatedPhrase(line: string, earlier: readonly string[], keep: readonly string[], given = ''): string | null {
  if (earlier.length === 0 || mostlyUnspaced(line)) return null;
  const event = new Set(words(given, keep).map((w) => w.key));
  const distinctive = (w: Word) => w.key !== HOLE && w.key.length >= 3 && !COMMON.has(w.key) && !event.has(w.key);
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

/** A word both distinctive and adjacent to another: the phrases the two checks below compare. */
function pairs(ws: Word[], distinctive: (w: Word) => boolean): { key: string; raw: string }[] {
  const out: { key: string; raw: string }[] = [];
  for (let i = 0; i + 1 < ws.length; i++) {
    if (distinctive(ws[i]) && distinctive(ws[i + 1])) out.push({ key: `${ws[i].key} ${ws[i + 1].key}`, raw: `${ws[i].raw} ${ws[i + 1].raw}` });
  }
  return out;
}
const distinctiveFor = (given: string, keep: readonly string[]) => {
  const event = new Set(words(given, keep).map((w) => w.key));
  return (w: Word) => w.key !== HOLE && w.key.length >= 3 && !COMMON.has(w.key) && !event.has(w.key);
};

/**
 * A repeated opening image (story memory, 2026-12-27: "The amber light…" opened 4 lines in 6): a distinctive
 * two-word phrase in the line's first 6 words that is also in the first 6 words of one of the last 6 earlier lines.
 * Distinctive as in `repeatedPhrase`; names, `keep` and the event's own words never count. The phrase, or null.
 */
export function repeatedOpening(line: string, earlier: readonly string[], keep: readonly string[], given = ''): string | null {
  if (earlier.length === 0 || mostlyUnspaced(line)) return null;
  const distinctive = distinctiveFor(given, keep);
  const mine = pairs(words(line, keep).slice(0, 6), distinctive);
  const theirs = new Set(earlier.slice(-6).flatMap((e) => pairs(words(e, keep).slice(0, 6), distinctive).map((p) => p.key)));
  return mine.find((p) => theirs.has(p.key))?.raw ?? null;
}

/**
 * A repeated look (story memory, 2026-12-27: one character's "brushy tail" in nearly every line about them): a
 * distinctive two-word phrase in the line that is in the profile of a character it's about and in one of the last 3
 * earlier lines. The phrase, or null.
 */
export function repeatedLook(line: string, earlier: readonly string[], profiles: readonly string[], keep: readonly string[], given = ''): string | null {
  if (earlier.length === 0 || profiles.length === 0 || mostlyUnspaced(line)) return null;
  const distinctive = distinctiveFor(given, keep);
  const described = new Set(profiles.flatMap((p) => pairs(words(p, keep), distinctive).map((x) => x.key)));
  const recent = new Set(earlier.slice(-3).flatMap((e) => pairs(words(e, keep), distinctive).map((x) => x.key)));
  return pairs(words(line, keep), distinctive).find((p) => described.has(p.key) && recent.has(p.key))?.raw ?? null;
}

/** What a rewrite is asked to avoid: a repeated phrase, else a repeated opening image, else a repeated look; or null. */
export function repetition(line: string, earlier: readonly string[], keep: readonly string[], given: string, profiles: readonly string[]): string | null {
  return repeatedPhrase(line, earlier, keep, given) ?? repeatedOpening(line, earlier, keep, given) ?? repeatedLook(line, earlier, profiles, keep, given);
}

/**
 * A note that says something changed hands or belongs to someone (story memory's paid check, 2026-12-28: told not
 * to, 2 folds in 6 still wrote "Vael gave Kestrel the key to their ship" and "offered Kestrel a ship key … the game
 * alone tracks possession"): a handover or ownership word together with a key, a ship or money. Only the game says
 * what anyone has, so a fold's point or world line like that is dropped in code. A handover of anything else ("handed
 * Vael a cup of tea"), or a key or a ship on its own, passes.
 */
const HANDOVER = /\b(?:gave|give[sn]?|giving|handed|hand(?:s|ing)?\s+over|offer(?:s|ed|ing)?|pass(?:es|ed|ing)\s+(?:over|on)|lent|loan(?:s|ed)?|sold|sells?|selling|bought|buys?|buying|traded|paid|pays|paying|owns?|owned|owner|owning|possess(?:es|ed|ion)?|belongs?|belonged|promis(?:e|es|ed|ing)|receiv(?:e|es|ed|ing)|(?:yours|theirs|his|hers|mine)\s+now|is\s+(?:now\s+)?(?:yours|theirs|his|hers|mine))\b/i;
const VALUABLE = /\b(?:keys?|keycards?|ships?|shuttles?|vessels?|credits?|money|coins?|cash|payment|deed)\b/i;
export const handoverClaim = (text: string): boolean => HANDOVER.test(text) && VALUABLE.test(text);
