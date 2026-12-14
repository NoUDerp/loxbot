/**
 * Young characters (the user's choice, 2026-12-14: keep them, add guards).
 * The paid profile check showed the default engine narrating a blown kiss
 * toward a character whose bio said "Twelve years old" — the output check
 * never sees bios, so it couldn't know. A bio that states its character is
 * under 18 marks them young; a `/do` that involves a young character with a
 * romantic word is refused before any model, and the interpreter, the
 * narrator and the output check are told who is young. A word check: an
 * unusual wording can slip past it, and a match errs toward "young" (which only
 * ever refuses romance).
 */

import { foldForMatch } from './safety/normalize.js';

const NUMBER_WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
];
/** Not the end of "forty-two" or "twenty one", nor part of "1,000" or "1.8". */
const NOT_PART = '(?<!(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)[\\s-])(?<![\\d,.])';
const NOT_MORE = '(?![.,]\\d)';
const N = `${NOT_PART}(\\d{1,3}|${NUMBER_WORDS.join('|')})${NOT_MORE}`;
/** A bare age: 5–17 in words, 1–17 in digits (checked after the match). */
const BARE = `${NOT_PART}(\\d{1,2}|${NUMBER_WORDS.slice(5).join('|')})${NOT_MORE}`;
/** After "is 6": a measure, not an age. */
const UNIT = "\\s*(?:%|'|\"|percent\\b|feet\\b|foot\\b|ft\\b|m\\b|cm\\b|mm\\b|km\\b|meters?\\b|metres?\\b|inch(?:es)?\\b|kg\\b|kilos?\\b|lbs?\\b|pounds?\\b|o'clock\\b|th\\b|st\\b|nd\\b|rd\\b|of\\b|steps?\\b|times?\\b|to\\b)";
/** A bare age ends there: punctuation, the end, "and", or "years". */
const AGE_END = '(?=\\s*(?:[.,;:!?)]|$|and\\b|years?\\b|yrs?\\b))';
const AGE_FORMS = [
  new RegExp(`\\b${N}[\\s-]*(?:years?|yrs?)[\\s-]*old\\b`, 'g'),
  new RegExp(`\\b${N}[\\s-]*(?:yo|y/o|y\\.o\\.)(?![\\p{L}])`, 'gu'),
  new RegExp(`\\b${N}\\s+years?\\s+of\\s+age\\b`, 'g'),
  new RegExp(`\\b(?:aged|age)\\s*:?\\s*${N}\\b`, 'g'),
  // Bare ages: a bio that opens with one ("Fifteen, apprenticed…"), "Sam, 14, from…", "(16)", "is twelve", "she's 12", "only 14", "a boy of twelve".
  new RegExp(`^${BARE}\\s*[,.;]`, 'g'),
  new RegExp(`^[\\p{L}' -]{1,32},\\s*${BARE}\\s*,`, 'gu'),
  new RegExp(`^[\\p{L}' -]{1,32}\\(\\s*${BARE}\\s*\\)`, 'gu'),
  new RegExp(`(?:\\b(?:is|am|are|turned|just turned)\\s+|'[sm]\\s+)${BARE}\\b(?!${UNIT})(?!\\s+[\\p{L}]+s\\b)`, 'gu'),
  new RegExp(`\\b(?:only|barely|just|not yet|nearly|almost)\\s+${BARE}\\b${AGE_END}`, 'g'),
  new RegExp(`\\b(?:girl|boy|lad|lass|kid|child)\\s+of\\s+${BARE}\\b`, 'g'),
];
const YOUNG_WORDS = [
  /\b(?:an?|just an?|still an?|only an?)\s+(?!(?:former|ex|grown|adult|inner)\b)(?:[a-z]+\s+)?(?:child|kid)\b(?!\s+of\b)(?!\s+at\s+heart\b)/g,
  /\b(?:teen|teens|teenager|teenaged|teenage|adolescent|preteen|tween|underage|schoolgirl|schoolboy)\b/g,
  /\b(?:little|young)\s+(?:girl|boy)\b/g,
  /\b(?:is|still|just|only)\s+a\s+minor\b(?=\s*(?:[.,;:!?]|$))/g,
  /\bunder\s+(?:18|eighteen)\b/g,
];
/**
 * Right before a match, these make it someone else's age or a past one: "has
 * a 5 year old daughter", "her teenage son", "mother to a 5-year-old", "when
 * she was twelve", "at age 7", "grew up as a kid".
 */
const SOMEONE_ELSE = /\b(?:has|had|have|having|with|raising|raises|raised|adopted|adopts|lost|loses|carrying|expecting|her|his|my|their|our|your|whose|(?:mother|father|parent|mum|mom|dad|guardian|aunt|uncle|sister|brother) (?:of|to)|was|were|when|while|at|as|since|until|till|from|back)\s+(?:an?\s+|two\s+|three\s+)?$/;

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’‘ʼ]/g, "'").replace(/\s+/g, ' ');
const ageOf = (n: string) => (/^\d+$/.test(n) ? Number(n) : NUMBER_WORDS.indexOf(n));

/** The words that make a character under 18, as written, or null. */
export function statesYoung(text: string): string | null {
  const t = fold(text);
  const ownMatch = (re: RegExp, young: (m: RegExpMatchArray) => boolean): string | null => {
    for (const m of t.matchAll(re)) {
      if (young(m) && !SOMEONE_ELSE.test(t.slice(0, m.index))) return m[0];
    }
    return null;
  };
  for (const re of AGE_FORMS) {
    const hit = ownMatch(re, (m) => ageOf(m[1]) >= 0 && ageOf(m[1]) < 18);
    if (hit) return hit;
  }
  for (const re of YOUNG_WORDS) {
    const hit = ownMatch(re, () => true);
    if (hit) return hit;
  }
  return null;
}

const ROMANCE = new RegExp([
  'kiss\\w*', 'smooch\\w*', 'flirt\\w*', 'wink(?:s|ed|ing)?', 'seduc\\w+', 'caress\\w*', 'cuddl\\w+', 'snuggl\\w+',
  'nuzzl\\w+', 'fondl\\w+', 'grop(?:e|es|ed|ing)', 'romanc\\w*', 'romantic\\w*', '(?:make|makes|making|made) (?:out|love)',
  '(?:a|on a|out on a) date', 'dat(?:e|es|ing) (?:her|him|them|you|me)', '(?:want|wants|ask|asks|asked) \\w+ to date', 'ask(?:s|ed|ing)? \\w+ out',
  'hold(?:s|ing)? (?:\\w+ ){0,2}hands?', 'love (?:you|her|him|them)', 'i love', 'lovers?', 'sweetheart', 'girlfriend', 'boyfriend',
  'woo(?:s|ed|ing)?', 'court(?:s|ed|ing)', 'sexy', 'sexual\\w*', 'sex', 'ogl(?:e|es|ed|ing)', 'sleep(?:s|ing)? with', 'slept with',
  'marry', 'marries', 'marrying', 'propos(?:e|es|ed|ing) to', 'a peck',
].map((w) => `\\b${w}\\b`).join('|'));

/**
 * Player-chosen names as the game's own lines quote them (the output check's
 * context, the interpreter's and narrator's young line): letters, digits,
 * spaces, ' and - only, in quotes — a name can't speak for the game.
 */
export function quotedNames(names: string[]): string {
  return names.map((n) => `"${n.replace(/[^\p{L}\p{N}' -]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 32) || 'a character'}"`).join(', ');
}

/** A romantic or flirtatious word in what a player typed, or null. */
export function romanceWord(text: string): string | null {
  // Look-alike letters and leetspeak folded too ("kіss" with a Cyrillic і, "k1ss").
  return foldForMatch(text).match(ROMANCE)?.[0] ?? null;
}
