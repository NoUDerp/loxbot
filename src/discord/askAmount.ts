import type { ChatInputCommandInteraction } from 'discord.js';
import { amountChoices } from '../lib/amountChoices.js';
import { askChoice } from './reactionPrompt.js';

/**
 * How many of an item (2026-12-21): `amount:` if they gave one, else asked, else one. Asked on the private reply even
 * when the question before it was in the channel: "as many as you can carry" gives away how much they carry.
 * Null when they didn't answer.
 */
export async function askAmount(interaction: ChatInputCommandInteraction, name: string, have: number, fit?: number, room?: 'you can carry' | 'fit'): Promise<number | null> {
  const given = interaction.options.getInteger('amount');
  if (given !== null) return given;
  const choices = amountChoices(have, fit, room);
  return choices.length ? askChoice(interaction, `How many ${name}?`, choices, { private: true }) : 1;
}
