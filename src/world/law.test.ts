// src/world/law.test.ts
import Database from 'better-sqlite3';
import { describe, it, expect, beforeEach } from 'vitest';
import { SCHEMA } from '../db/schema.js';
import type { Db } from '../types.js';
import { getWanted } from '../db/repositories/wanted.js';
import { createPlayer, getPlayer, getBalance, addBalance } from '../db/repositories/players.js';
import { setRespawnLocationId } from '../db/repositories/config.js';
import { isWanted, getWantedStatus, markWanted, clearWanted, sweepExpiredWanted, accuse, apprehend, payFine } from './law.js';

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

function spawn(db: Db, id: string, loc: string | null) {
  createPlayer(db, { userId: id, characterName: id, species: 's', locationId: loc, now: 0 });
}

describe('accuse', () => {
  let db: Db;
  beforeEach(() => { db = mkDb(); });

  it('flags a co-located target as wanted for accusation (no victim)', () => {
    spawn(db, 'acc', 'loc1'); spawn(db, 'tgt', 'loc1');
    expect(accuse(db, 'acc', 'tgt', 1000)).toEqual({ ok: true });
    const w = getWantedStatus(db, 'tgt', 2000)!;
    expect(w.crime).toBe('accusation');
    expect(w.victim_id).toBeNull();
    expect(w.finable).toBe(1);
  });

  it('rejects self, non-co-located, and cooldown', () => {
    spawn(db, 'acc', 'loc1'); spawn(db, 'tgt', 'loc1'); spawn(db, 'far', 'loc2');
    expect(accuse(db, 'acc', 'acc', 1000).ok).toBe(false);
    expect(accuse(db, 'acc', 'far', 1000).ok).toBe(false);
    expect(accuse(db, 'acc', 'tgt', 1000).ok).toBe(true);
    expect(accuse(db, 'acc', 'tgt', 1000 + 1000).ok).toBe(false); // within 5min cooldown
    expect(accuse(db, 'acc', 'tgt', 1000 + 300_000).ok).toBe(true); // cooldown elapsed
  });
});

describe('apprehend', () => {
  let db: Db;
  beforeEach(() => {
    db = mkDb();
    setRespawnLocationId(db, 'respawn');
  });

  it('kills a co-located wanted target, clears their wanted, leaves apprehender unflagged', () => {
    spawn(db, 'cop', 'loc1'); spawn(db, 'crook', 'loc1');
    markWanted(db, { userId: 'crook', crime: 'theft', finable: 1, fine: 100, victimId: null }, 1000);
    const res = apprehend(db, 'cop', 'crook', 2000);
    expect(res.ok).toBe(true);
    expect(res.fromLocationId).toBe('loc1');
    expect(res.respawnLocationId).toBe('respawn');
    expect(getPlayer(db, 'crook')!.current_location_id).toBe('respawn');
    expect(isWanted(db, 'crook', 2000)).toBe(false);
    expect(isWanted(db, 'cop', 2000)).toBe(false);
  });

  it('rejects a non-wanted target and a non-co-located apprehender (mutating nothing)', () => {
    spawn(db, 'cop', 'loc1'); spawn(db, 'innocent', 'loc1'); spawn(db, 'far', 'loc2');
    expect(apprehend(db, 'cop', 'innocent', 2000).ok).toBe(false);
    markWanted(db, { userId: 'far', crime: 'theft', finable: 1, fine: 100, victimId: null }, 1000);
    expect(apprehend(db, 'cop', 'far', 2000).ok).toBe(false);
    expect(isWanted(db, 'far', 2000)).toBe(true); // unchanged
  });
});

describe('payFine', () => {
  let db: Db;
  beforeEach(() => { db = mkDb(); });

  it('splits a fine: restitution to victim, remainder to sink, then clears', () => {
    spawn(db, 'crook', 'loc1'); spawn(db, 'victim', 'loc1');
    addBalance(db, 'crook', 500);
    markWanted(db, { userId: 'crook', crime: 'theft', finable: 1, fine: 100, victimId: 'victim' }, 1000);
    const res = payFine(db, 'crook', 2000);
    expect(res).toMatchObject({ ok: true, paidVictim: 50, paidSink: 50 }); // default 50%
    expect(getBalance(db, 'crook')).toBe(400);
    expect(getBalance(db, 'victim')).toBe(50);
    expect(isWanted(db, 'crook', 2000)).toBe(false);
  });

  it('sinks the whole fine when there is no victim (accusation)', () => {
    spawn(db, 'crook', 'loc1');
    addBalance(db, 'crook', 500);
    markWanted(db, { userId: 'crook', crime: 'accusation', finable: 1, fine: 100, victimId: null }, 1000);
    const res = payFine(db, 'crook', 2000);
    expect(res).toMatchObject({ ok: true, paidVictim: 0, paidSink: 100 });
    expect(getBalance(db, 'crook')).toBe(400);
  });

  it('rejects when not wanted, not finable, or too poor (mutating nothing)', () => {
    spawn(db, 'crook', 'loc1');
    expect(payFine(db, 'crook', 2000).ok).toBe(false); // not wanted
    markWanted(db, { userId: 'crook', crime: 'assault', finable: 0, fine: 100, victimId: null }, 1000);
    expect(payFine(db, 'crook', 2000).ok).toBe(false); // not finable
    expect(isWanted(db, 'crook', 2000)).toBe(true);
    addBalance(db, 'crook', 50);
    markWanted(db, { userId: 'crook', crime: 'theft', finable: 1, fine: 100, victimId: null }, 1500);
    expect(payFine(db, 'crook', 2000).ok).toBe(false); // balance 50 < fine 100
    expect(getBalance(db, 'crook')).toBe(50);
  });
});
