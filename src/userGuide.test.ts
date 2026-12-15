import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Command, MenuCommand } from './types.js';

/**
 * docs/USER_GUIDE.md is what players and GMs are linked to. This keeps it from
 * silently falling behind the bot: every slash command, every `/gm` group, every
 * top-level `/ai` subcommand or group, and every message menu must be named in
 * it. (It can't check that the prose is right — see "Keeping the user guide
 * current" in CLAUDE.md.)
 */

const guide = readFileSync(new URL('../docs/USER_GUIDE.md', import.meta.url), 'utf8');

const SUBCOMMAND = 1;
const GROUP = 2;

async function load<T>(dir: string): Promise<T[]> {
  const files = readdirSync(new URL(`./${dir}/`, import.meta.url)).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  return Promise.all(files.map(async (f) => ((await import(new URL(`./${dir}/${f}`, import.meta.url).href)) as { default: T }).default));
}

describe('docs/USER_GUIDE.md', () => {
  it('names every slash command, /gm group and top-level /ai entry', async () => {
    const commands = await load<Command>('commands');
    expect(commands.length).toBeGreaterThan(30);
    const missing: string[] = [];
    for (const c of commands) {
      const json = c.data.toJSON();
      if (!guide.includes(`/${json.name}`)) missing.push(`/${json.name}`);
      if (json.name !== 'gm' && json.name !== 'ai') continue;
      for (const o of json.options ?? []) {
        if (json.name === 'gm' && o.type !== GROUP) continue;
        if (o.type !== GROUP && o.type !== SUBCOMMAND) continue;
        if (!guide.includes(`/${json.name} ${o.name}`)) missing.push(`/${json.name} ${o.name}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('names every message menu', async () => {
    const menus = await load<MenuCommand>('menus');
    expect(menus.length).toBeGreaterThan(0);
    const missing = menus.map((m) => m.data.name).filter((name) => !guide.includes(name));
    expect(missing).toEqual([]);
  });
});
