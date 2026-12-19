import type { Command } from '../types.js';
import doCommand, { doCommandData } from './do.js';

/** `/roleplay` (2026-12-19): another name for `/rp`, roleplay only (src/commands/rp.ts). */
const roleplay: Command = {
  ...doCommand,
  data: doCommandData('roleplay', 'The same as /rp: roleplay only. Game actions need /do.'),
};

export default roleplay;
