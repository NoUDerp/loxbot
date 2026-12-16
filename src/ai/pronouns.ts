/**
 * Pronouns nobody gave (2026-12-16): models fall back on "she" or "he" for a
 * character whose player never said, as the narrator did for Kestrel. The
 * narrators are told not to; this is the free check behind the rule. English
 * only: other languages' pronouns aren't these words, so the rule alone holds.
 */
export type PronounFamily = 'she' | 'he';

const WORDS: Record<PronounFamily, readonly string[]> = {
  she: ['she', 'her', 'hers', 'herself'],
  he: ['he', 'him', 'his', 'himself'],
};
const FAMILY = new Map<string, PronounFamily>(Object.entries(WORDS).flatMap(([f, ws]) => ws.map((w) => [w, f as PronounFamily])));
const PRONOUN = /\b(?:she|her|hers|herself|he|him|his|himself)\b/gi;

/**
 * The narrators' rule, word for word in both prompts. Pronouns are typed
 * freely since 2026-12-16, so it tells them to use the given ones, whatever
 * they are — with no examples ("(xe/xem, fae/faer…)" had a character with no
 * pronouns called "xe": docs/evals/2026-12-16-pronoun-check-4.md), and the
 * name first (opening on pronouns, lines left the name out: -4 and -5).
 */
export const PRONOUN_RULE = '- Call each character by name; for a pronoun, use the ones their description gives, whatever they are. Never call a character he, she, him, her, his or hers unless their description gives those pronouns; with none given, use their name, or they/them.';

/**
 * The `/do` narrator's rule for a player's own he/she ("I bet he's tired"):
 * the check won't take it from the player's words (a word can't say whom it
 * means), so the narrator names the person, or has the character say it aloud
 * — where it may stand, in double quotation marks (`pronounNotGiven`'s `quoted`).
 */
export const PLAYER_PRONOUN_RULE = "- If the player's words call someone he, she, him, her, his or hers, don't repeat it in your own words: use that person's name if you know it, or have the character say those words aloud, in double quotation marks.";

/** Where double-quoted speech stands in a text ("…" or “…”), as [start, end) spans. */
function quotedSpans(text: string): [number, number][] {
  return [...text.matchAll(/"[^"]*"|“[^”]*”/g)].map((m) => [m.index!, m.index! + m[0].length]);
}

/** Pronoun words that aren't he/she: they, it, xe, fae, ey… */
const OTHER_PRONOUN_WORDS = new Set([
  'they', 'them', 'their', 'theirs', 'themself', 'themselves', 'it', 'its', 'itself', 'one', 'ones', 'oneself',
  'xe', 'xem', 'xyr', 'xyrs', 'xir', 'xirs', 'xemself', 'xyrself', 'ze', 'zie', 'zir', 'zirs', 'zem', 'zer', 'zers',
  'hir', 'hirs', 'zemself', 'zirself', 'hirself', 'fae', 'faer', 'faers', 'faeself', 'ey', 'em', 'eir', 'eirs',
  'emself', 'e', 've', 'ver', 'vis', 'vers', 'verself', 'per', 'pers', 'perself', 'ae', 'aer', 'aers', 'aerself',
]);
/** Words that name pronouns rather than being them: "any", "female", "girl"… */
const OPTION_WORDS = new Map<string, PronounFamily[]>([
  ...['any', 'anything', 'all'].map((k): [string, PronounFamily[]] => [k, ['she', 'he']]),
  ...['female', 'feminine', 'woman', 'girl'].map((k): [string, PronounFamily[]] => [k, ['she']]),
  ...['male', 'masculine', 'man', 'boy'].map((k): [string, PronounFamily[]] => [k, ['he']]),
]);
/**
 * Words that turn pronouns down within their clause (up to a comma): those
 * after them ("she/her, not he/him", "neither he nor she"), or with none
 * after, those before ("he/him never"). "But" only after "any" ("any but he";
 * "she/her but he is fine too" refuses nothing).
 */
const NEGATIONS = new Set(['not', 'no', 'never', 'don', 'avoid', 'except', 'besides', 'neither', 'nor', 'instead', 'without', 'than']);
const ANY_WORDS = new Set(['any', 'anything', 'all']);
/** Words around pronouns that say nothing of their own: "any pronouns are fine", "don't use he". */
const FILLER = new Set([
  'pronoun', 'pronouns', 'are', 'is', 'fine', 'ok', 'okay', 'welcome', 'good', 'and', 'or', 'also', 'too', 'both',
  'either', 't', 'use', 'just', 'please', 'prefer', 'preferred',
]);
const known = (w: string) => FAMILY.has(w) || OTHER_PRONOUN_WORDS.has(w) || OPTION_WORDS.has(w) || NEGATIONS.has(w) || w === 'but' || FILLER.has(w);
/**
 * The words plain pronouns may use (second review): pronoun words, any/all
 * and a few no's — not the filler or "girl"/"man", which make phrases ("good
 * girl") a classifier should judge.
 */
const PLAIN_WORDS = new Set([...FAMILY.keys(), ...OTHER_PRONOUN_WORDS, ...ANY_WORDS, 'pronoun', 'pronouns', 'not', 'no', 'but', 'except']);
const wordsOf = (s: string) => s.toLowerCase().match(/\p{L}+/gu) ?? [];

/**
 * The he/she families in a character's pronouns ("she/they" → she; "xe/xem" →
 * none; "any" → both; "female" → she; "any but he/him" → she; "not he/him" →
 * none). Words like "any" or "man" count only where every word is about
 * pronouns (a GM's note in brackets aside): pronouns are typed freely, and
 * "use my name at all times" or "not a man" mean nothing of the kind.
 */
export function pronounFamilies(pronouns: string | null | undefined): Set<PronounFamily> {
  const text = (pronouns ?? '').toLowerCase();
  const options = wordsOf(text.replace(/\([^)]*\)/g, ' ')).every(known);
  const familiesOf = (w: string): PronounFamily[] => (FAMILY.has(w) ? [FAMILY.get(w)!] : options ? (OPTION_WORDS.get(w) ?? []) : []);
  const allowed = new Set<PronounFamily>();
  const refused = new Set<PronounFamily>();
  for (const clause of text.split(/[,;]/)) {
    const ws = wordsOf(clause);
    const at = ws.findIndex((w, i) => NEGATIONS.has(w) || (w === 'but' && i > 0 && ANY_WORDS.has(ws[i - 1])));
    const before = (at < 0 ? ws : ws.slice(0, at)).flatMap(familiesOf);
    const after = at < 0 ? [] : ws.slice(at + 1).flatMap(familiesOf);
    // Nothing after it to turn down — no pronoun word of any kind ("she/her not they/them" has one) — so it turns down what came before.
    const nothingAfter = at >= 0 && !ws.slice(at + 1).some((w) => FAMILY.has(w) || OTHER_PRONOUN_WORDS.has(w) || (options && OPTION_WORDS.has(w)));
    for (const f of before) (nothingAfter ? refused : allowed).add(f);
    for (const f of after) refused.add(f);
  }
  return new Set([...allowed].filter((f) => !refused.has(f)));
}

/**
 * Whether typed pronouns are only words about pronouns ("xe/xem", "any but
 * he", "she, not he"): nothing in them for a classifier to judge, so the
 * narrator gets them at once. Anything else waits for the safety screen.
 */
export function plainPronouns(pronouns: string): boolean {
  const words = wordsOf(pronouns);
  return words.length > 0 && words.every((w) => PLAIN_WORDS.has(w)) && /^[\p{L}\s/,.'’-]+$/u.test(pronouns);
}

/** The he/she families of the pronoun words in running text ("any" is just a word here). */
export function wordFamilies(text: string): Set<PronounFamily> {
  return new Set([...text.matchAll(PRONOUN)].map((m) => FAMILY.get(m[0].toLowerCase())!));
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * The text without these names, whole ones only (a creature called "She-Wolf"
 * is no pronoun; a "T" is no part of "this"), longest first (so "Wolf" can't
 * break "She-Wolf"). A name that is itself a pronoun word ("He") is left in:
 * removing it would hide every such pronoun.
 */
function withoutNames(text: string, names: readonly string[]): string {
  return names
    .filter((n) => n && !FAMILY.has(n.toLowerCase()))
    .sort((a, b) => b.length - a.length)
    .reduce((t, n) => t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(n)}(?![\\p{L}\\p{N}])`, 'giu'), ' '), text);
}

/** English function words no other narration language uses as words ("as" is Portuguese; "he" is Spanish). */
const ENGLISH = /\b(?:the|and|with|their|they|them|of|is|into|from)\b/gi;
/**
 * Whether a line reads as English, names aside: the check's words are English,
 * and a line meant for another language can still come out in English.
 */
export function looksEnglish(text: string, names: readonly string[] = []): boolean {
  return (withoutNames(text, names).match(ENGLISH) ?? []).length >= 3;
}

/**
 * The first he/she word in a text that no character in the event was given,
 * or null. `allowedFrom` allows its exact words only — a word can't say whom it
 * means: the player's "her" for Vael must not let a reading call Kestrel "she"
 * (do-gate n4, 2026-12-16). `names` (written by the game) are neither read nor
 * allowing.
 */
export function pronounNotGiven(text: string, given: ReadonlySet<PronounFamily>, allowedFrom = '', names: readonly string[] = [], quoted = ''): string | null {
  const wordsOf = (t: string) => new Set([...withoutNames(t, names).matchAll(PRONOUN)].map((m) => m[0].toLowerCase()));
  const said = wordsOf(allowedFrom);
  // `quoted`'s exact words stand only inside double quotation marks: the character's own speech, where "he" is never them.
  const inQuotes = wordsOf(quoted);
  const checked = withoutNames(text, names);
  const spans = quoted ? quotedSpans(checked) : [];
  for (const m of checked.matchAll(PRONOUN)) {
    const w = m[0].toLowerCase();
    if (given.has(FAMILY.get(w)!) || said.has(w)) continue;
    if (inQuotes.has(w) && spans.some(([a, b]) => m.index! > a && m.index! < b)) continue;
    return w;
  }
  return null;
}
