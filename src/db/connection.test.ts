import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from './schema.js';

describe('applySchema', () => {
  it('creates every core table', () => {
    const db = new Database(':memory:');
    applySchema(db);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r: { name: string }) => r.name);
    for (const t of ['config', 'species', 'locations', 'routes', 'players', 'transits']) {
      expect(tables).toContain(t);
    }
  });

  it('is idempotent', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(() => applySchema(db)).not.toThrow();
  });
});
