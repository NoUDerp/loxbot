import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  addWorldCategory,
  getTravelSeconds,
  getWorldCategoryIds,
  removeWorldCategory,
  setSpawnLocationId,
  getSpawnLocationId,
  setTravelSeconds,
  getWantedRoleId,
  setWantedRoleId,
  getWantedDurationMs,
  setWantedDurationMs,
  getWantedFine,
  setWantedFine,
  getWantedRestitutionPct,
  setWantedRestitutionPct,
  getWalkSecondsDefault,
  getVehicleSecondsDefault,
  setVehicleSecondsDefault,
  getVehicleFareDefault,
  setVehicleFareDefault,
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

  it('returns the default cross-planet travel seconds then round-trips an override', () => {
    const db = freshDb();
    expect(getTravelSeconds(db)).toBe(60);
    setTravelSeconds(db, 90);
    expect(getTravelSeconds(db)).toBe(90);
  });

  it('removes a world category', () => {
    const db = freshDb();
    addWorldCategory(db, 'cat1');
    addWorldCategory(db, 'cat2');
    removeWorldCategory(db, 'cat1');
    expect(getWorldCategoryIds(db)).toEqual(['cat2']);
  });
});

describe('wanted config', () => {
  it('returns documented defaults then round-trips', () => {
    const db = freshDb();
    expect(getWantedRoleId(db)).toBeUndefined();
    expect(getWantedDurationMs(db)).toBe(3600000);
    expect(getWantedFine(db)).toBe(100);
    expect(getWantedRestitutionPct(db)).toBe(50);
    setWantedRoleId(db, 'role-9');
    setWantedDurationMs(db, 1800000);
    setWantedFine(db, 250);
    setWantedRestitutionPct(db, 70);
    expect(getWantedRoleId(db)).toBe('role-9');
    expect(getWantedDurationMs(db)).toBe(1800000);
    expect(getWantedFine(db)).toBe(250);
    expect(getWantedRestitutionPct(db)).toBe(70);
  });
});

describe('vehicle-travel config defaults', () => {
  it('returns sane defaults and persists overrides', () => {
    const db = freshDb();
    expect(getWalkSecondsDefault(db)).toBe(60);
    expect(getVehicleSecondsDefault(db)).toBe(10);
    expect(getVehicleFareDefault(db)).toBe(25);
    setVehicleSecondsDefault(db, 5);
    setVehicleFareDefault(db, 40);
    expect(getVehicleSecondsDefault(db)).toBe(5);
    expect(getVehicleFareDefault(db)).toBe(40);
  });
});
