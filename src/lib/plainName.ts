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
 * escaped where it appears, longest first. What is already escaped is left alone: each escape pair ("\\_", "\\\\") is
 * read first and kept, so a line the game escaped is never escaped twice, even for a name that is only "\\" (review,
 * 2026-12-30). Other text is left alone.
 */
export function escapeNamesIn(text: string, names: readonly string[]): string {
  const marked = [...new Set(names)].filter((n) => n && plainName(n) !== n).sort((a, b) => b.length - a.length);
  if (!marked.length) return text;
  const re = new RegExp(`(\\\\[\\\\*_~\`|[])|(?:${marked.map(escapeRegExp).join('|')})`, 'g');
  return text.replace(re, (m, pair: string | undefined) => pair ?? plainName(m));
}

/** The narrator's line, `*…*`, with the names it kept escaped inside the italics (movement and weather lines). */
export function namesShown(text: string, names: readonly string[]): string {
  const wrapped = text.length > 1 && text.startsWith('*') && text.endsWith('*');
  return wrapped ? `*${escapeNamesIn(text.slice(1, -1), names)}*` : escapeNamesIn(text, names);
}
