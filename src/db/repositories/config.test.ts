import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  addWorldCategory,
  getTravelDurations,
  getWorldCategoryIds,
  removeWorldCategory,
  setSpawnLocationId,
  getSpawnLocationId,
  setTravelDuration,
} from './config.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('config repo', () => {
  it('round-trips a scalar setting', () => {
    const db = freshDb();
    expect(getSpawnLocationId(db)).toBeUndefined();
    setSpawnLocationId(db, 'loc1');
    expect(getSpawnLocationId(db)).toBe('loc1');
  });

  it('stores world categories as a set', () => {
    const db = freshDb();
    addWorldCategory(db, 'cat1');
    addWorldCategory(db, 'cat1');
    addWorldCategory(db, 'cat2');
    expect(getWorldCategoryIds(db).sort()).toEqual(['cat1', 'cat2']);
  });

  it('returns default travel durations then overrides one', () => {
    const db = freshDb();
    expect(getTravelDurations(db)).toEqual({ walk: 60, bike: 30, vehicle: 10 });
    setTravelDuration(db, 'walk', 90);
    expect(getTravelDurations(db).walk).toBe(90);
  });

  it('removes a world category', () => {
    const db = freshDb();
    addWorldCategory(db, 'cat1');
    addWorldCategory(db, 'cat2');
    removeWorldCategory(db, 'cat1');
    expect(getWorldCategoryIds(db)).toEqual(['cat2']);
  });
});
