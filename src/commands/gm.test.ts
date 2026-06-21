import Database from 'better-sqlite3';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { isGm, runBackup } from './gm.js';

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
