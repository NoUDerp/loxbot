import { escapeMarkdown } from 'discord.js';

/**
 * A name as typed, shown as typed: markdown escaped, and "[" too, so a name can't turn into a link, bold or a
 * spoiler in a line the game writes (2026-12-19; moved here from src/ai/do/visible.ts on 2026-12-21, for the
 * arrival and departure lines).
 */
export const plainName = (name: string): string => escapeMarkdown(name).replace(/\[/g, '\\[');

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Names in a line someone else wrote (the narrator's), shown as typed (2026-12-21): each name with markdown in it is
 * escaped where it appears, longest first, unless it already is (a "\" before it). Other text is left alone.
 */
export function escapeNamesIn(text: string, names: readonly string[]): string {
  const marked = [...new Set(names)].filter((n) => n && plainName(n) !== n).sort((a, b) => b.length - a.length);
  if (!marked.length) return text;
  const re = new RegExp(`(?<!\\\\)(?:${marked.map(escapeRegExp).join('|')})`, 'g');
  return text.replace(re, (m) => plainName(m));
}
