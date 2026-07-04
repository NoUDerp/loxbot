import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { getMood, adjustMood, moodFactorFor } from './mood.js';

function db0() { const db = new Database(':memory:'); applySchema(db); return db; }

describe('mood core', () => {
  it('defaults to 50s and factor 1.0', () => {
    const db = db0();
    expect(getMood(db, 'u1')).toEqual({ happiness: 50, energy: 50, comfort: 50, sociability: 50 });
    expect(moodFactorFor(db, 'u1')).toBeCloseTo(1.0, 5);
  });

  it('adjusts and clamps to [0,100]', () => {
    const db = db0();
    adjustMood(db, 'u1', { happiness: 30, energy: -70 });
    expect(getMood(db, 'u1')).toMatchObject({ happiness: 80, energy: 0 });
    adjustMood(db, 'u1', { happiness: 100 });
    expect(getMood(db, 'u1').happiness).toBe(100); // clamped
  });

  it('factor spans 0.85..1.15 from happiness+energy', () => {
    const db = db0();
    adjustMood(db, 'u1', { happiness: 50, energy: 50 }); // -> 100/100
    expect(moodFactorFor(db, 'u1')).toBeCloseTo(1.15, 5);
    const db2 = db0();
    adjustMood(db2, 'u2', { happiness: -50, energy: -50 }); // -> 0/0
    expect(moodFactorFor(db2, 'u2')).toBeCloseTo(0.85, 5);
  });
});
