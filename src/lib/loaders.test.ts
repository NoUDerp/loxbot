import { readdirSync } from 'node:fs';
import type { Client } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { loadCommands } from './loadCommands.js';
import { loadEvents } from './loadEvents.js';
import { isModuleFile } from './moduleFiles.js';

/**
 * The loaders import every module in their folder. Under `npm run dev` (tsx on
 * src/) a test file there was imported too, and importing one outside Vitest
 * throws, so the bot couldn't start (found 2026-12-19, review of /me).
 */
const sources = (dir: string) => readdirSync(new URL(`../${dir}/`, import.meta.url)).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));

describe('isModuleFile', () => {
  it('takes .ts and .js modules, never tests or type declarations', () => {
    expect(['do.ts', 'do.js', 'me.ts'].filter(isModuleFile)).toEqual(['do.ts', 'do.js', 'me.ts']);
    expect(['do.test.ts', 'do.test.js', 'types.d.ts', 'notes.md', 'do.ts.map'].filter(isModuleFile)).toEqual([]);
  });
});

describe('loadCommands', () => {
  it('loads one command per source file, skipping tests, with no two of the same name', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const commands = await loadCommands();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    expect(commands).toHaveLength(sources('commands').length);
    const names = commands.map((c) => c.data.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining(['do', 'me']));
  });
});

describe('loadEvents', () => {
  it('wires one handler per source file, skipping tests', async () => {
    // ready.ts reads the bot's settings on import; tests blank the token (vitest.config.ts), so a fake one.
    vi.stubEnv('DISCORD_TOKEN', 'not-a-token');
    vi.stubEnv('CLIENT_ID', '1');
    const on = vi.fn();
    const once = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await loadEvents({ on, once } as unknown as Client);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    expect(on.mock.calls.length + once.mock.calls.length).toBe(sources('events').length);
    vi.unstubAllEnvs();
  });
});
