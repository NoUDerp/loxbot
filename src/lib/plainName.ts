/**
 * A name as typed, shown as typed: markdown escaped, and "[" too, so a name can't turn into a link, bold or a
 * spoiler in a line the game writes (2026-12-19; moved here from src/ai/do/visible.ts on 2026-12-21, for the
 * arrival and departure lines). Every such character, one by one: discord.js's `escapeMarkdown` leaves some of a
 * run ("****") bare, which could close the bold around the name (review, 2026-12-21).
 */
export const plainName = (name: string): string => name.replace(/[\\*_~`|[]/g, '\\$&');

/** A custom Discord emoji, captured, to split a GM's emoji on: the parts at odd indexes are emoji. */
export const CUSTOM_EMOJI = /(<a?:\w+:\d+>)/;

/**
 * A GM's emoji, shown as typed: escaped like a name (2026-12-28), except each custom Discord emoji in it, "<:name:id>"
 * or "<a:name:id>", left whole: a "\\" inside one breaks it (review, 2026-12-30; also beside other emoji).
 */
export const emojiShown = (emoji: string): string =>
  emoji.split(CUSTOM_EMOJI).map((part, i) => (i % 2 ? part : plainName(part))).join('');

/**
 * `plainName` undone (review, 2026-12-30): a line as Discord shows it, names as typed. What story memory keeps of a
 * posted line, and how a reported line is matched to what the narrator wrote.
 */
export const unescapeMarkdown = (text: string): string => text.replace(/\\([\\*_~`|[])/g, '$1');

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Names in a line someone else wrote (the narrator's), shown as typed (2026-12-21): each name with markdown in it is
 * escaped where it appears. One the narrator escaped itself, wholly or only at its start ("\*Kes_"), is shown as typed
 * too (sixth and seventh reviews, 2026-12-31): each name is looked for in those forms as well as as typed. The line
 * is read left to right, the longest form first at each place; where one name as typed is another escaped, it is read
 * as the escaped one. A name that is only "\" still escapes every backslash the narrator writes. Other text is left
 * alone. Raw text only, as the narrator wrote it: a line the game writes is escaped where it is written (`/do`'s with
 * `plainLine`, others with `plainName`) and never comes here (fifth review).
 */
export function escapeNamesIn(text: string, names: readonly string[]): string {
  const marked = [...new Set(names)].filter((n) => n && plainName(n) !== n);
  if (!marked.length) return text;
  const shownAs = new Map<string, string>();
  for (const n of marked) shownAs.set(plainName(n), plainName(n)); // escaped already: kept
  for (const n of marked) if (/^[\\*_~`|[]/.test(n) && !shownAs.has(`\\${n}`)) shownAs.set(`\\${n}`, plainName(n)); // only its start
  for (const n of marked) if (!shownAs.has(n)) shownAs.set(n, plainName(n));
  const forms = [...shownAs.keys()].sort((a, b) => b.length - a.length);
  return text.replace(new RegExp(forms.map(escapeRegExp).join('|'), 'g'), (m) => shownAs.get(m) ?? m);
}

/**
 * Shown text cut to at most `max` characters, never ending in a lone backslash (which would escape what follows) or in
 * half of an emoji (seventh review, 2026-12-31).
 */
export function cutEscaped(text: string, max: number): string {
  let cut = text.slice(0, Math.max(0, max));
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  const run = /\\*$/.exec(cut)![0].length;
  return run % 2 ? cut.slice(0, -1) : cut;
}

/**
 * A line the game writes, as a template: everything put into it (a name, an item, a place, a summary) is shown as
 * typed, the line around it as written (fifth review, 2026-12-30). `/do`'s plain lines are written with it.
 */
export function plainLine(parts: TemplateStringsArray, ...values: (string | number)[]): string {
  return parts.reduce((line, part, i) => line + plainName(String(values[i - 1])) + part);
}

/** The narrator's line, `*…*`, with the names it kept escaped inside the italics (movement and weather lines). */
export function namesShown(text: string, names: readonly string[]): string {
  const wrapped = text.length > 1 && text.startsWith('*') && text.endsWith('*');
  return wrapped ? `*${escapeNamesIn(text.slice(1, -1), names)}*` : escapeNamesIn(text, names);
}
