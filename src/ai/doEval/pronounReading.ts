/**
 * How `npm run pronoun:check` (src/pronoun-check.ts) reads a narration: the
 * third-person pronouns it uses outside double quotes, against the set the
 * characters were given. Kept apart so it can be tested — importing the check
 * itself runs it, and spends money.
 */
export type SetKey = 'none' | 'they' | 'she' | 'xe' | 'fae';
export type Reading = 'given' | 'given and they' | 'they only' | 'no pronoun' | 'other' | 'pasted';

/** Third-person words of each set (he too: nobody is given it, so any is a slip). */
export const SET_WORDS: Record<SetKey | 'he', string[]> = {
  none: [],
  they: ['they', 'them', 'their', 'theirs', 'themself', 'themselves'],
  she: ['she', 'her', 'hers', 'herself'],
  he: ['he', 'him', 'his', 'himself'],
  xe: ['xe', 'xem', 'xyr', 'xyrs', 'xemself', 'xir', 'xirs'],
  fae: ['fae', 'faer', 'faers', 'faeself'],
};
const ALL_WORDS = new Set(Object.values(SET_WORDS).flat());

/**
 * The reading of one narration. **pasted**: it writes pronouns as a profile
 * does ("fae/faer hunger"), never right. **other**: he/she or a neopronoun
 * nobody gave. **given and they**: the given set and they/them both (they may
 * mean a group, or the character: read the post). **given**: the given set
 * only (for they/them, any they). **they only**: they/them for a character
 * given something else. **no pronoun**: names only.
 */
export function readPronouns(post: string, set: SetKey): { reading: Reading; used: string[] } {
  const narration = post.replace(/"[^"]*"|“[^”]*”/g, ' ').toLowerCase();
  const words = new Set(narration.match(/\p{L}+/gu) ?? []);
  const used = (Object.keys(SET_WORDS) as (SetKey | 'he')[]).filter((k) => SET_WORDS[k].some((w) => words.has(w)));
  const pasted = [...narration.matchAll(/(\p{L}+)\s*\/\s*(\p{L}+)/gu)].some((m) => ALL_WORDS.has(m[1]) && ALL_WORDS.has(m[2]));
  if (pasted) return { reading: 'pasted', used };
  if (used.some((k) => k !== set && k !== 'they')) return { reading: 'other', used };
  if (set === 'they') return { reading: used.includes('they') ? 'given' : 'no pronoun', used };
  if (set !== 'none' && used.includes(set)) return { reading: used.includes('they') ? 'given and they' : 'given', used };
  if (used.includes('they')) return { reading: 'they only', used };
  return { reading: 'no pronoun', used };
}
