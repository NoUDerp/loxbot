import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getShipSpec, listShipSpecs, removeShipSpec, setShipSpec } from './shipSpecs.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('shipSpecs repo', () => {
  it('sets, reads, and lists ship specs', () => {
    const db = freshDb();
    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 0.8, speed_multiplier: 0.5 });
    setShipSpec(db, { item_id: 'hauler', fuel_multiplier: 1.5, speed_multiplier: 1.2 });
    expect(getShipSpec(db, 'scout')).toMatchObject({ fuel_multiplier: 0.8, speed_multiplier: 0.5 });
    expect(listShipSpecs(db)).toHaveLength(2);
  });
  it('upserts on redefine', () => {
    const db = freshDb();
    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 0.8, speed_multiplier: 0.5 });
    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 0.6, speed_multiplier: 0.4 });
    expect(getShipSpec(db, 'scout')).toMatchObject({ fuel_multiplier: 0.6, speed_multiplier: 0.4 });
    expect(listShipSpecs(db)).toHaveLength(1);
  });
  it('removes a spec', () => {
    const db = freshDb();
    setShipSpec(db, { item_id: 'scout', fuel_multiplier: 0.8, speed_multiplier: 0.5 });
    removeShipSpec(db, 'scout');
    expect(getShipSpec(db, 'scout')).toBeUndefined();
  });
});
