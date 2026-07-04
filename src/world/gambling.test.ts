import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, addBalance, getBalance } from '../db/repositories/players.js';
import { addGamblingLocation } from '../db/repositories/config.js';
import { getMood } from './mood.js';
import { resolveGamble } from './gambling.js';

function setup() {
  const db = new Database(':memory:');
  applySchema(db);
  createPlayer(db, { userId: 'u1', characterName: 'V', species: 's', locationId: 'orass', now: 0 });
  addGamblingLocation(db, 'orass');
  addBalance(db, 'u1', 100);
  return db;
}

describe('resolveGamble', () => {
  it('rejects when not at a gambling location', () => {
    const db = setup();
    createPlayer(db, { userId: 'u2', characterName: 'W', species: 's', locationId: 'street', now: 0 });
    addBalance(db, 'u2', 100);
    expect(resolveGamble(db, 'u2', 'coinflip', 50, 0, () => 0).outcome).toBe('rejected');
  });

  it('rejects a non-positive or unaffordable bet', () => {
    const db = setup();
    expect(resolveGamble(db, 'u1', 'coinflip', 0, 0, () => 0).outcome).toBe('rejected');
    expect(resolveGamble(db, 'u1', 'coinflip', 999, 0, () => 0).outcome).toBe('rejected');
  });

  it('coinflip win pays floor(bet × 0.9) at the default 5% edge and lifts mood', () => {
    const db = setup();
    const r = resolveGamble(db, 'u1', 'coinflip', 100, 0, () => 0.1); // < 0.5 → win
    expect(r).toMatchObject({ outcome: 'won', profit: 90 });
    expect(getBalance(db, 'u1')).toBe(190);
    expect(getMood(db, 'u1').happiness).toBeGreaterThan(50); // win lifts mood
  });

  it('coinflip loss forfeits the bet', () => {
    const db = setup();
    const r = resolveGamble(db, 'u1', 'coinflip', 100, 0, () => 0.9); // >= 0.5 → lose
    expect(r).toMatchObject({ outcome: 'lost', loss: 100 });
    expect(getBalance(db, 'u1')).toBe(0);
  });

  it('dice pays floor(bet × 4.7) on a 6', () => {
    const db = setup();
    const r = resolveGamble(db, 'u1', 'dice', 10, 0, () => 0.95); // floor(0.95×6)+1 = 6 → win
    expect(r).toMatchObject({ outcome: 'won', profit: 47 });
    expect(getBalance(db, 'u1')).toBe(147);
  });
});
