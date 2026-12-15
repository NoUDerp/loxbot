/**
 * Which characters present a player's text refers to, the way players type:
 * any casing, accents or not, small misspellings ("hug mira", "wave at Mria").
 * Careful with everyday words: a name that is also a word ("Will", "Salt")
 * counts on its own only with a capital, and titles ("Captain") never do on
 * their own. Used to pick the profiles a `/do` narration gets.
 */

/** Lowercase with accents removed: how names and text are compared. */
export const foldName = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** `capital`: written with a capital where a sentence doesn't start, so the capital says "name". */
interface Token { folded: string; at: number; capital: boolean }
const tokens = (s: string): Token[] =>
  [...s.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => {
    const before = s.slice(0, m.index).replace(/[\s*_"'“”‘’([]+$/u, '');
    const opensSentence = before === '' || /[.!?;:]$/.test(before);
    return { folded: foldName(m[0]), at: m.index, capital: /^\p{Lu}/u.test(m[0]) && !opensSentence };
  });
const partsOf = (name: string) => tokens(name).map((t) => t.folded);
const chars = (s: string) => Array.from(s);

/** Titles and joining words: part of a full name, never a name on their own. */
const NEVER_ALONE = new Set([
  'the', 'a', 'an', 'and', 'of', 'de', 'del', 'da', 'di', 'von', 'van', 'la', 'le', 'el',
  'mr', 'mrs', 'ms', 'miss', 'mister', 'sir', 'lady', 'lord', 'dame', 'madam', 'master',
  'dr', 'doc', 'doctor', 'captain', 'capt', 'commander', 'officer', 'sergeant', 'sarge', 'chief', 'boss',
  'king', 'queen', 'prince', 'princess', 'duke', 'baron', 'count', 'saint', 'st',
  'old', 'young', 'big', 'little', 'uncle', 'auntie', 'father', 'mother', 'brother', 'sister',
]);

/** Names that are also everyday words: on their own they count only with a capital ("hug Will", not "it will"). */
const NAME_WORDS = new Set([
  'will', 'may', 'can', 'mark', 'grace', 'hope', 'faith', 'joy', 'rose', 'ivy', 'holly', 'lily', 'daisy',
  'pearl', 'ruby', 'amber', 'jade', 'penny', 'dawn', 'eve', 'summer', 'autumn', 'winter', 'spring',
  'june', 'april', 'august', 'sky', 'rain', 'storm', 'river', 'ash', 'stone', 'rock', 'flint', 'salt',
  'iron', 'steel', 'coal', 'gold', 'silver', 'red', 'black', 'white', 'grey', 'gray', 'green', 'brown', 'blue',
  'jack', 'bill', 'pat', 'rob', 'sue', 'drew', 'chase', 'frank', 'guy', 'art', 'ray', 'dean', 'page',
  'hunter', 'smith', 'cook', 'baker', 'miner', 'guard', 'wolf', 'fox', 'crow', 'raven', 'hawk', 'bear',
  'robin', 'wren', 'finch', 'sparrow', 'sly', 'sunny', 'rusty', 'lucky', 'buddy', 'kid', 'friend',
  'honey', 'angel', 'star', 'nova', 'echo', 'ghost', 'shadow', 'blade',
]);

/** Optimal string alignment distance: an insertion, deletion, substitution or swap of neighbours costs 1. */
export function editDistance(a: string, b: string): number {
  const x = chars(a);
  const y = chars(b);
  const d = Array.from({ length: x.length + 1 }, (_, i) => Array.from({ length: y.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[x.length][y.length];
}

/**
 * Whether a word is a small misspelling of a name part (both folded), with the
 * same first letter; parts under 4 letters must be exact. Two neighbours
 * swapped ("Mria") always counts. Otherwise, written with a capital (`capital`):
 * one edit for 5–7 letters, two for 8 or more; without one — where everyday
 * words are ("stare" isn't "Stane", "store" isn't "Storm") — one edit, and only
 * in a name of 7 letters or more ("kestral").
 */
export function misspells(word: string, part: string, capital = true): boolean {
  const w = chars(word);
  const p = chars(part);
  if (p.length < 4 || word === part || w[0] !== p[0]) return false;
  const dist = editDistance(word, part);
  const swap = w.length === p.length && dist === 1 && [...w].sort().join('') === [...p].sort().join('');
  if (swap) return true;
  if (p.length === 4) return false;
  return capital ? dist <= (p.length >= 8 ? 2 : 1) : p.length >= 7 && dist <= 1;
}

export interface PersonRef { name: string; userId: string }

/**
 * The characters present that a text names, in the order first named (the
 * actor never). A full name counts in any casing and with small misspellings;
 * so does one part of a name (3+ letters) that no one else here shares — unless
 * it is a title, or an everyday word without a capital (see `misspells` for
 * how far a spelling may stray). A word that could be two people's names
 * counts for neither. `mask`: the scene's own names (places,
 * items, creatures, resources) — words in them are never a person.
 */
export function mentionedPeople(text: string, people: PersonRef[], opts: { actor: string; mask?: string[] }): string[] {
  const toks = tokens(text);
  const taken = new Set<number>();
  const runAt = (parts: string[], i: number, fuzzy: boolean) =>
    i + parts.length <= toks.length &&
    parts.every((p, k) => !taken.has(i + k) && (toks[i + k].folded === p || (fuzzy && !NEVER_ALONE.has(p) && misspells(toks[i + k].folded, p))));
  const takeRuns = (parts: string[], fuzzy: boolean, onHit?: (at: number) => void) => {
    if (!parts.length) return;
    for (let i = 0; i < toks.length; i++) {
      if (!runAt(parts, i, fuzzy)) continue;
      for (let k = 0; k < parts.length; k++) taken.add(i + k);
      onHit?.(toks[i].at);
    }
  };
  // The actor's full name and the scene's own names first: never anyone here.
  takeRuns(partsOf(opts.actor), false);
  for (const m of opts.mask ?? []) takeRuns(partsOf(m), false);

  const found = new Map<string, number>();
  const hit = (userId: string, at: number) => { if (!found.has(userId) || found.get(userId)! > at) found.set(userId, at); };
  // Full names of two parts or more, longest first, so "Mira Tal" is read before "Mira".
  const named = people.map((p) => ({ ...p, parts: partsOf(p.name) })).filter((p) => p.parts.length > 0);
  for (const p of [...named].filter((p) => p.parts.length > 1).sort((a, b) => b.parts.length - a.parts.length)) {
    takeRuns(p.parts, true, (at) => hit(p.userId, at));
  }
  // Single words: one part of someone's name. The actor's first name is a candidate, so a shared one names no one.
  const actorFirst = partsOf(opts.actor)[0];
  const owners: { userId: string | null; parts: string[] }[] = [
    ...named.map((p) => ({ userId: p.userId, parts: p.parts.filter((x) => chars(x).length >= 3 && !NEVER_ALONE.has(x)) })),
    ...(actorFirst ? [{ userId: null, parts: [actorFirst] }] : []),
  ];
  toks.forEach((t, i) => {
    if (taken.has(i) || NEVER_ALONE.has(t.folded) || (!t.capital && NAME_WORDS.has(t.folded))) return;
    const exact = owners.filter((o) => o.parts.includes(t.folded));
    const match = exact.length ? exact : owners.filter((o) => o.parts.some((p) => misspells(t.folded, p, t.capital)));
    if (match.length === 1 && match[0].userId) hit(match[0].userId, t.at);
  });
  return [...found.entries()].sort((a, b) => a[1] - b[1]).map(([userId]) => userId);
}

/**
 * Everyone here a text might name — for the young-character guard, where a
 * miss costs more than a false alarm (src/ai/young.ts). Unlike
 * `mentionedPeople`: a word that could be two people's names counts for both,
 * the actor's name hides no one, short names count (exactly), and the scene's
 * own names aren't masked. Everyday words still count only with a capital.
 * Always includes everyone `mentionedPeople` finds.
 */
export function mayNamePeople(text: string, people: PersonRef[], opts: { actor: string; mask?: string[] }): string[] {
  const found = new Set(mentionedPeople(text, people, opts));
  const toks = tokens(text).filter((t) => !NEVER_ALONE.has(t.folded) && (t.capital || !NAME_WORDS.has(t.folded)));
  for (const p of people) {
    const parts = partsOf(p.name).filter((x) => !NEVER_ALONE.has(x));
    if (toks.some((t) => parts.some((x) => t.folded === x || misspells(t.folded, x, t.capital)))) found.add(p.userId);
  }
  return people.map((p) => p.userId).filter((id) => found.has(id));
}
