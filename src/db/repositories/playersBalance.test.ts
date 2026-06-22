import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createPlayer } from './players.js';
import { addBalance, getBalance } from './players.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  createPlayer(db, { userId: 'u1', characterName: 'U', species: 's', locationId: null, now: 0 });
  return db;
}

describe('player balance', () => {
  it('defaults to 0 for a new player', () => {
    const db = freshDb();
    expect(getBalance(db, 'u1')).toBe(0);
  });
  it('returns 0 for an unknown player', () => {
    const db = freshDb();
    expect(getBalance(db, 'nobody')).toBe(0);
  });
  it('adds and subtracts credits', () => {
    const db = freshDb();
    addBalance(db, 'u1', 100);
    expect(getBalance(db, 'u1')).toBe(100);
    addBalance(db, 'u1', -30);
    expect(getBalance(db, 'u1')).toBe(70);
  });
});
