import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { createTransit, deleteTransit, getTransit, listTransits } from './transits.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

const row = {
  user_id: 'u1',
  from_id: 'loc1',
  to_id: 'loc2',
  method: 'walk',
  depart_at: 1000,
  arrive_at: 1060,
};

describe('transits repo', () => {
  it('creates, reads, lists, and deletes a transit', () => {
    const db = freshDb();
    createTransit(db, row);
    expect(getTransit(db, 'u1')).toMatchObject(row);
    expect(listTransits(db)).toHaveLength(1);
    deleteTransit(db, 'u1');
    expect(getTransit(db, 'u1')).toBeUndefined();
  });

  it('overwrites an existing transit for the same user (upsert)', () => {
    const db = freshDb();
    createTransit(db, row);
    createTransit(db, { ...row, to_id: 'loc3', method: 'bike', arrive_at: 2000 });
    expect(getTransit(db, 'u1')).toMatchObject({ to_id: 'loc3', method: 'bike', arrive_at: 2000 });
    expect(listTransits(db)).toHaveLength(1);
  });
});
