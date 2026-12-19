import type { Command } from '../types.js';
import doCommand, { doCommandData } from './do.js';

/**
 * `/rp` (2026-12-19): `/do`, roleplay only. A reading that is a game action is
 * turned down, pointing to `/do`; anything else is narrated as `/do` narrates
 * roleplay. The mode comes from the command's name (`modeFor`).
 */
const rp: Command = {
  ...doCommand,
  data: doCommandData('rp', 'Roleplay only: say what your character does. Game actions need /do.'),
};

export default rp;
