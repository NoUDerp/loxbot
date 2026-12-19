import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Client } from 'discord.js';
import { isModuleFile } from './moduleFiles.js';

const here = dirname(fileURLToPath(import.meta.url));
const eventsDir = join(here, '..', 'events');

export interface BotEvent {
  name: string;
  once?: boolean;
  execute: (...args: unknown[]) => Promise<void> | void;
}

/** Discover event modules in src/events and wire them onto the client. */
export async function loadEvents(client: Client): Promise<void> {
  const files = readdirSync(eventsDir).filter(isModuleFile);

  for (const file of files) {
    const mod = await import(pathToFileURL(join(eventsDir, file)).href);
    const event = mod.default as BotEvent | undefined;
    if (!event?.name || !event?.execute) {
      console.warn(`Skipping ${file}: missing "name" or "execute" export.`);
      continue;
    }
    if (event.once) {
      client.once(event.name, (...args) => event.execute(...args));
    } else {
      client.on(event.name, (...args) => event.execute(...args));
    }
  }
}
