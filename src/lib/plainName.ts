import { escapeMarkdown } from 'discord.js';

/**
 * A name as typed, shown as typed: markdown escaped, and "[" too, so a name can't turn into a link, bold or a
 * spoiler in a line the game writes (2026-12-19; moved here from src/ai/do/visible.ts on 2026-12-21, for the
 * arrival and departure lines).
 */
export const plainName = (name: string): string => escapeMarkdown(name).replace(/\[/g, '\\[');
