import type { Command } from '../types.js';
import doCommand, { doCommandData } from './do.js';

/**
 * `/i` (2026-12-21): another name for `/do`, as in "/i run around in circles". It replaces `/me`
 * (2026-12-19), which Discord already has built in: players picked Discord's by mistake.
 */
const i: Command = {
  ...doCommand,
  data: doCommandData('i', 'The same as /do: say what your character does, in your own words.'),
};

export default i;
