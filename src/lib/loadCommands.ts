import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Command } from '../types.js';
import { isModuleFile } from './moduleFiles.js';

const here = dirname(fileURLToPath(import.meta.url));
const commandsDir = join(here, '..', 'commands');

/** Discover and import every command module in src/commands. */
export async function loadCommands(): Promise<Command[]> {
  const files = readdirSync(commandsDir).filter(isModuleFile);

  const commands: Command[] = [];
  for (const file of files) {
    const mod = await import(pathToFileURL(join(commandsDir, file)).href);
    const command = mod.default as Command | undefined;
    if (command?.data && typeof command.execute === 'function') {
      commands.push(command);
    } else {
      console.warn(`Skipping ${file}: missing "data" or "execute" export.`);
    }
  }
  return commands;
}
