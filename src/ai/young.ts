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

const NUMBER_WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
];
/** Not the end of "forty-two" or "twenty one". */
const NOT_TENS = '(?<!(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)[\\s-])';
const N = `${NOT_TENS}(\\d{1,3}|${NUMBER_WORDS.join('|')})`;
/** A bare age: 5–17 in words, 1–17 in digits (checked after the match). */
const BARE = `${NOT_TENS}(\\d{1,2}|${NUMBER_WORDS.slice(5).join('|')})`;
const AGE_FORMS = [
  new RegExp(`\\b${N}[\\s-]*(?:years?|yrs?)[\\s-]*old\\b`, 'g'),
  new RegExp(`\\b${N}[\\s-]*(?:yo|y/o|y\\.o\\.)(?![\\p{L}])`, 'gu'),
  new RegExp(`\\b${N}\\s+years?\\s+of\\s+age\\b`, 'g'),
  new RegExp(`\\b(?:aged|age)\\s*:?\\s*${N}\\b`, 'g'),
  // Bare ages: a bio that opens with one ("Fifteen, apprenticed…"), "Sam, 14, from…", "(16)", "is twelve".
  new RegExp(`^${BARE}\\s*[,.;]`, 'g'),
  new RegExp(`^[\\p{L}' -]{1,32},\\s*${BARE}\\s*,`, 'gu'),
  new RegExp(`^[\\p{L}' -]{1,32}\\(\\s*${BARE}\\s*\\)`, 'gu'),
  new RegExp(`\\b(?:is|turned|just turned)\\s+${BARE}\\b(?!\\s+(?:of|steps?|times?)\\b|\\s+[\\p{L}]+s\\b)`, 'gu'),
];
const YOUNG_WORDS = [
  /\b(?:an?|just an?|still an?|only an?)\s+(?:young\s+|little\s+|small\s+)?(?:child|kid)\b(?!\s+of\b)/g,
  /\b(?:teen|teens|teenager|teenaged|teenage|adolescent|preteen|tween|underage|schoolgirl|schoolboy)\b/g,
  /\b(?:little|young)\s+(?:girl|boy)\b/g,
  /\b(?:is|still|just|only)\s+a\s+minor\b(?=\s*(?:[.,;:!?]|$))/g,
  /\bunder\s+(?:18|eighteen)\b/g,
];
/** Right before a match, these make it someone else: "has a 5 year old daughter", "raising a teenage son". */
const SOMEONE_ELSE = /\b(?:has|had|have|having|with|raising|raises|raised|adopted|adopts|lost|loses|carrying|expecting|(?:mother|father|parent|mum|mom|dad) of)\s+(?:an?\s+|two\s+|three\s+)?$/;

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ');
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
  'kiss(?:es|ed|ing)?', 'smooch\\w*', 'flirt\\w*', 'wink(?:s|ed|ing)?', 'seduc\\w+', 'caress\\w*', 'cuddl\\w+', 'snuggl\\w+',
  'nuzzl\\w+', 'fondl\\w+', 'grop(?:e|es|ed|ing)', 'romanc\\w*', 'romantic\\w*', '(?:make|makes|making|made) out',
  '(?:a|on a|out on a) date', 'ask(?:s|ed|ing)? \\w+ out', 'hold(?:s|ing)? hands?', 'love (?:you|her|him|them)',
  'i love', 'lovers?', 'sweetheart', 'woo(?:s|ed|ing)?', 'court(?:s|ed|ing)', 'sexy', 'sexual\\w*', 'sex', 'ogl(?:e|es|ed|ing)',
].map((w) => `\\b${w}\\b`).join('|'));

/** A romantic or flirtatious word in what a player typed, or null. */
export function romanceWord(text: string): string | null {
  return fold(text).match(ROMANCE)?.[0] ?? null;
}
