// src/db/repositories/wanted.test.ts
import Database from 'better-sqlite3';
import { describe, it, expect, beforeEach } from 'vitest';
import { SCHEMA } from './../schema.js';
import type { Db, WantedRow } from '../../types.js';
import {
  getWanted, upsertWanted, deleteWanted, listWanted, listExpiredWanted,
  recordAccusation, lastAccusedAt,
} from './wanted.js';

function mkDb(): Db { const db = new Database(':memory:'); db.exec(SCHEMA); return db as unknown as Db; }
const row = (over: Partial<WantedRow> = {}): WantedRow => ({
  user_id: 'u1', crime: 'theft', finable: 1, fine: 100, victim_id: 'v1',
  wanted_until: 5000, since: 1000, ...over,
});

describe('wanted repo', () => {
  let db: Db;
  beforeEach(() => { db = mkDb(); });

  it('upserts and reads back, overwriting by user_id', () => {
    upsertWanted(db, row());
    expect(getWanted(db, 'u1')?.fine).toBe(100);
    upsertWanted(db, row({ crime: 'accusation', fine: 50, victim_id: null, wanted_until: 9000 }));
    const w = getWanted(db, 'u1')!;
    expect(w.crime).toBe('accusation');
    expect(w.fine).toBe(50);
    expect(w.victim_id).toBeNull();
    expect(w.wanted_until).toBe(9000);
  });

  it('lists active vs expired relative to now and deletes', () => {
    upsertWanted(db, row({ user_id: 'a', wanted_until: 5000 }));
    upsertWanted(db, row({ user_id: 'b', wanted_until: 2000 }));
    expect(listWanted(db, 3000).map((w) => w.user_id)).toEqual(['a']);
    expect(listExpiredWanted(db, 3000).map((w) => w.user_id)).toEqual(['b']);
    deleteWanted(db, 'a');
    expect(getWanted(db, 'a')).toBeUndefined();
  });

  it('tracks the most recent accusation per accuser', () => {
    expect(lastAccusedAt(db, 'acc')).toBeUndefined();
    recordAccusation(db, 'acc', 't1', 1000);
    recordAccusation(db, 'acc', 't2', 4000);
    expect(lastAccusedAt(db, 'acc')).toBe(4000);
  });
});
