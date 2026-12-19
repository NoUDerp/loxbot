import type { Command } from '../types.js';
import doCommand, { doCommandData } from './do.js';

/** `/me` (2026-12-19): another name for `/do`. The same text, the same code, the same limits. */
const me: Command = {
  ...doCommand,
  data: doCommandData('me', 'The same as /do: say what your character does, in your own words.'),
};

export default me;
