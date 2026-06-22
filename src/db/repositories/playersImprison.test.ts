import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createPlayer, getPlayer, setImprisoned } from './players.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('player imprisonment', () => {
  it('defaults imprisoned to 0 and charge to null', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'loc1', now: 1 });
    expect(getPlayer(db, 'u1')).toMatchObject({ imprisoned: 0, charge: null });
  });
  it('createPlayer can start a player imprisoned with a charge', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'cell', now: 1, imprisoned: true, charge: 'trespassing' });
    expect(getPlayer(db, 'u1')).toMatchObject({ imprisoned: 1, charge: 'trespassing' });
  });
  it('setImprisoned toggles the flag and charge', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'cell', now: 1, imprisoned: true, charge: 'x' });
    setImprisoned(db, 'u1', false, null);
    expect(getPlayer(db, 'u1')).toMatchObject({ imprisoned: 0, charge: null });
  });
  it('re-registering (upsert) updates imprisoned', () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'loc1', now: 1 });
    createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'cell', now: 2, imprisoned: true });
    expect(getPlayer(db, 'u1')).toMatchObject({ imprisoned: 1, charge: null });
  });
});
