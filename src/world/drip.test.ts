import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { getBalance, createPlayer } from '../db/repositories/players.js';
import { setDripAmount, setDripCapPerWindow, setDripWindowSeconds } from '../db/repositories/config.js';
import { grantDrip } from './drip.js';

function db0() {
  const db = new Database(':memory:');
  applySchema(db);
  setDripAmount(db, 10); setDripCapPerWindow(db, 25); setDripWindowSeconds(db, 100);
  createPlayer(db, { userId: 'u1', characterName: 'Test', species: 'Human', locationId: null, now: 0 });
  return db;
}

describe('grantDrip', () => {
  it('grants the amount, caps per window, and resets after the window', () => {
    const db = db0();
    expect(grantDrip(db, 'u1', 0)).toBe(10);   // 10 earned
    expect(grantDrip(db, 'u1', 10)).toBe(10);  // 20 earned
    expect(grantDrip(db, 'u1', 20)).toBe(5);   // capped at 25 (only 5 left)
    expect(grantDrip(db, 'u1', 30)).toBe(0);   // cap reached
    expect(getBalance(db, 'u1')).toBe(25);
    // after the window (100s from window_start=0) it resets
    expect(grantDrip(db, 'u1', 100_000)).toBe(10);
    expect(getBalance(db, 'u1')).toBe(35);
  });
});
