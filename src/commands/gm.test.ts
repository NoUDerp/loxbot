import Database from 'better-sqlite3';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import gm, { isGm, runBackup } from './gm.js';

describe('isGm', () => {
  const db = new Database(':memory:');
  applySchema(db);
  db.prepare("INSERT INTO config (key, value) VALUES ('gm_role_id', 'gmrole')").run();

  it('allows administrators', () => {
    const member = { permissions: { has: () => true }, roles: { cache: new Map() } } as never;
    expect(isGm(member, db)).toBe(true);
  });
  it('allows the configured GM role', () => {
    const member = { permissions: { has: () => false }, roles: { cache: new Map([['gmrole', {}]]) } } as never;
    expect(isGm(member, db)).toBe(true);
  });
  it('rejects everyone else', () => {
    const member = { permissions: { has: () => false }, roles: { cache: new Map() } } as never;
    expect(isGm(member, db)).toBe(false);
  });
});

describe('runBackup', () => {
  it('writes a backup file via VACUUM INTO', () => {
    const db = new Database(':memory:');
    applySchema(db);
    const dir = mkdtempSync(join(tmpdir(), 'loxbackup-'));
    const path = runBackup(db, dir, 1700000000000);
    expect(existsSync(path)).toBe(true);
    expect(path).toMatch(/world-\d+\.db$/);
  });
});

describe('/gm stays within Discord\'s limits (review, 2026-12-17: it was at 7,919 of 8,000)', () => {
  type Opt = { name: string; description: string; options?: Opt[]; choices?: { name: string; value: string | number }[] };
  it('100-character descriptions, and under 8,000 characters in all, or Discord refuses the whole command', () => {
    let total = 0;
    const walk = (o: Opt) => {
      expect(o.description.length, o.name).toBeLessThanOrEqual(100);
      total += o.name.length + o.description.length;
      for (const c of o.choices ?? []) total += c.name.length + String(c.value).length;
      for (const c of o.options ?? []) walk(c);
    };
    walk(gm.data.toJSON() as unknown as Opt);
    expect(total).toBeLessThan(8000);
  });
});

describe('/gm condition add (review, 2026-12-30)', () => {
  it("limits a condition's name and emoji to 100 characters, so the weather post always fits", () => {
    type Opt = { name: string; max_length?: number; options?: Opt[] };
    const json = gm.data.toJSON() as unknown as { options: Opt[] };
    const add = json.options.find((o) => o.name === 'condition')!.options!.find((o) => o.name === 'add')!;
    expect(add.options!.find((o) => o.name === 'name')).toMatchObject({ max_length: 100 });
    expect(add.options!.find((o) => o.name === 'emoji')).toMatchObject({ max_length: 100 });
  });
});

describe('/gm config narration scene-lines (the scene so far, 2026-12-19)', () => {
  it('takes 0 to 20 recent lines (story memory, 2026-12-27)', () => {
    type Opt = { name: string; type: number; min_value?: number; max_value?: number; options?: Opt[] };
    const json = gm.data.toJSON() as unknown as { options: Opt[] };
    const narration = json.options.find((o) => o.name === 'config')!.options!.find((o) => o.name === 'narration')!;
    expect(narration.options!.find((o) => o.name === 'scene-lines')).toMatchObject({ min_value: 0, max_value: 20 });
  });
});
