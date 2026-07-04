import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getDripRow, upsertDrip } from './drip.js';

describe('drip repo', () => {
  it('lazy-defaults an absent row and upserts', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getDripRow(db, 'u1')).toMatchObject({ window_start: 0, earned: 0 });
    expect(db.prepare('SELECT COUNT(*) c FROM player_drip').get()).toMatchObject({ c: 0 });
    upsertDrip(db, 'u1', 1000, 20);
    expect(getDripRow(db, 'u1')).toMatchObject({ window_start: 1000, earned: 20 });
    upsertDrip(db, 'u1', 1000, 35);
    expect(getDripRow(db, 'u1').earned).toBe(35);
  });
});
