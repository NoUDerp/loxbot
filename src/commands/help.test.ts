import { readdirSync } from 'node:fs';
import Database from 'better-sqlite3';
import { Collection } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setCharacterPostsEnabled } from '../db/repositories/config.js';
import type { Command } from '../types.js';

const db = new Database(':memory:');
applySchema(db);
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const help = (await import('./help.js')).default;

/** Every command, as the bot loads them. */
async function all(): Promise<Collection<string, Command>> {
  const files = readdirSync(new URL('./', import.meta.url)).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  const list = await Promise.all(files.map(async (f) => ((await import(new URL(`./${f}`, import.meta.url).href)) as { default: Command }).default));
  return new Collection(list.map((c) => [c.data.name, c]));
}

async function shown(): Promise<string> {
  const editReply = vi.fn(async () => {});
  await help.execute({ guildId: 'g1', client: { commands: await all() }, editReply } as never);
  const sent = (editReply.mock.calls[0] as unknown as [{ embeds: { toJSON(): { description: string } }[] }])[0];
  return sent.embeds[0]!.toJSON().description;
}

describe('/help', () => {
  it('lists every command, and how to edit or delete a character post while they are on (2026-12-17), in an embed (text would pass 2,000 characters)', async () => {
    const on = await shown();
    expect(on).toContain('**/edit** — Edit your latest character post in this channel.');
    expect(on).toContain('Character posts: to edit or delete one, right-click or long-press it → **Apps**; `/edit` edits your latest; react ❌ to delete.');
    expect(on.length).toBeGreaterThan(2000); // why it's an embed
    expect(on.length).toBeLessThanOrEqual(4096);
    setCharacterPostsEnabled(db, false);
    expect(await shown()).not.toContain('Character posts:');
  });
});
