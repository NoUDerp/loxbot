/**
 * The `/do` guide and "what you can do here" (2026-12-19). The user: an empty
 * `/do` "should also give users a simple and terse guide to using the /do or /me
 * command (and include the limits)", and "That isn't something you can do
 * here." should "let a user know which actions are capable at that location".
 * All written by code from the scene: no AI, and never the model's own words.
 */
import type { Db } from '../../types.js';
import { getNarrationPlayerHourly } from '../narration.js';
import { PLAYER_TEXT_MAX_CHARS } from '../safety/guard.js';
import { DO_COOLDOWN_MS } from './gate.js';
import { TEMPLATES } from './prompts.js';
import type { DoScene } from './scene.js';
import { doTools } from './tools.js';

/** `/do` and `/i` do anything; `/rp` and `/roleplay` only roleplay. */
export type DoMode = 'do' | 'rp';

/**
 * Each interpreter action in a player's words, as "Here you can: …" lists it;
 * null: never listed. A test reads tools.ts, so a new action can't be missed.
 */
export const ABILITY_WORDS: Record<string, string | null> = {
  move: 'move to another place',
  book_shuttle: 'book a shuttle seat',
  charter: 'fly your own ship',
  load_ship: 'load your ship',
  unload_ship: 'unload your ship',
  pick_up: 'pick things up',
  drop: 'drop things',
  consume: 'eat or drink',
  hunt: 'hunt',
  gather: 'gather',
  mine: 'mine',
  loot: 'loot remains',
  craft: 'craft',
  pillage: 'raid a ruin',
  buy: 'buy',
  sell: 'sell',
  give: 'give things',
  give_credits: 'give credits',
  gamble: 'gamble',
  steal: 'steal',
  trade: 'trade',
  accuse: 'accuse someone',
  apprehend: 'apprehend someone wanted',
  look_at: 'look someone over',
  room: 'use a private room',
  pay_fine: 'pay your fine',
  look: 'look around',
  check: 'check your things (pack, credits, map, weather, wanted list)',
  edit_profile: 'change your profile',
  load_or_unload_ship: null, // offered only where it can't be done, so the game can say why
  roleplay: null, // said last, as "or roleplay anything else"
  clarify: null,
  cannot_do: null,
};

/** "Here you can: move to another place, …, or roleplay anything else." From the actions the interpreter is offered here. */
export function abilitiesHere(scene: DoScene): string {
  const words = [...new Set(doTools(scene).map((t) => ABILITY_WORDS[t.name]).filter((w): w is string => !!w))];
  return `Here you can: ${[...words, 'or roleplay anything else'].join(', ')}.`;
}

/** The refusal, with what can be done here. It suits an off-limits request too: it says nothing about why. */
export const refusedReply = (scene: DoScene): string => `${TEMPLATES.refused}\n${abilitiesHere(scene)}`;

/** Letters, digits or a pictograph: something to read. An emoji alone ("🫡") is roleplay, not a request for the guide. */
const WORDS = /[\p{L}\p{N}\p{Extended_Pictographic}]/u;
/** No text, nothing but punctuation, or just "help": the guide, not the interpreter. */
export function asksForGuide(text: string): boolean {
  return !WORDS.test(text) || /^\s*help\s*[.!?]*\s*$/i.test(text);
}

/** The guide, terse, with the limits from the settings; for `/do` and `/i`, what can be done here (when at a place). */
export function doGuide(db: Db, mode: DoMode, scene: DoScene | null): string {
  const limits = `• Up to ${PLAYER_TEXT_MAX_CHARS} characters. One at a time, then a ${DO_COOLDOWN_MS / 1000}-second pause, shared by \`/do\`, \`/i\`, \`/rp\` and \`/roleplay\`; and at most ${getNarrationPlayerHourly(db)} an hour.`;
  const words = '• Your words are never posted: the narrator writes what others see.';
  if (mode === 'rp') {
    return [
      '**How `/rp` and `/roleplay` work**',
      'Say what your character does, e.g. `/rp leans on the rail and hums`. It is narrated as roleplay: nothing changes in the game.',
      '• Anything that is a game action (moving, buying, hunting…) is turned down: use `/do` or `/i` for that.',
      words,
      limits,
    ].join('\n');
  }
  return [
    '**How `/do` and `/i` work**',
    'Say what your character does, in your own words, e.g. `/do head to the refinery` or `/i sharpen a knife by the fire`.',
    '• A game action (moving, buying, hunting…) happens for real; anything else is narrated as roleplay.',
    '• `/rp` and `/roleplay` only roleplay: they never do a game action.',
    words,
    '• Anything with a cost or a risk asks 👍/👎 first.',
    limits,
    ...(scene ? [abilitiesHere(scene)] : []),
  ].join('\n');
}
