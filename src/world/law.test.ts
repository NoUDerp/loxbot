// src/world/law.test.ts
import Database from 'better-sqlite3';
import { describe, it, expect, beforeEach } from 'vitest';
import { SCHEMA } from '../db/schema.js';
import type { Db } from '../types.js';
import { getWanted } from '../db/repositories/wanted.js';
import { isWanted, getWantedStatus, markWanted, clearWanted, sweepExpiredWanted } from './law.js';

function mkDb(): Db { const db = new Database(':memory:'); db.exec(SCHEMA); return db as unknown as Db; }

describe('law core', () => {
  let db: Db;
  beforeEach(() => { db = mkDb(); });

  it('marks a player wanted for the configured duration (default 1h)', () => {
    markWanted(db, { userId: 'u1', crime: 'theft', finable: 1, fine: 100, victimId: 'v1' }, 1000);
    const w = getWanted(db, 'u1')!;
    expect(w.wanted_until).toBe(1000 + 3600000);
    expect(w.since).toBe(1000);
    expect(isWanted(db, 'u1', 2000)).toBe(true);
  });

  it('expires lazily without deletion', () => {
    markWanted(db, { userId: 'u1', crime: 'theft', finable: 1, fine: 100, victimId: null }, 1000);
    const until = getWanted(db, 'u1')!.wanted_until;
    expect(isWanted(db, 'u1', until + 1)).toBe(false);
    expect(getWantedStatus(db, 'u1', until + 1)).toBeUndefined();
    expect(getWanted(db, 'u1')).toBeDefined(); // still physically present
  });

  it('a new crime overwrites and resets the timer', () => {
    markWanted(db, { userId: 'u1', crime: 'theft', finable: 1, fine: 100, victimId: 'v1' }, 1000);
    markWanted(db, { userId: 'u1', crime: 'accusation', finable: 1, fine: 100, victimId: null }, 5000);
    const w = getWanted(db, 'u1')!;
    expect(w.crime).toBe('accusation');
    expect(w.wanted_until).toBe(5000 + 3600000);
  });

  it('clears and sweeps expired rows', () => {
    markWanted(db, { userId: 'a', crime: 'theft', finable: 1, fine: 100, victimId: null }, 1000);
    clearWanted(db, 'a');
    expect(getWanted(db, 'a')).toBeUndefined();
    markWanted(db, { userId: 'b', crime: 'theft', finable: 1, fine: 100, victimId: null }, 1000);
    const swept = sweepExpiredWanted(db, 1000 + 3600000 + 1);
    expect(swept).toEqual(['b']);
    expect(getWanted(db, 'b')).toBeUndefined();
  });
});
