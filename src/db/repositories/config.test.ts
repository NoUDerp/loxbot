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
  getStarterBalance,
  setStarterBalance,
  getOrientationChannelId,
  setOrientationChannelId,
  getTraitOptions,
  setTraitOptions,
  getHouseEdge, setHouseEdge,
  getDripAmount, setDripAmount, getDripCapPerWindow, setDripCapPerWindow,
  getDripWindowSeconds, setDripWindowSeconds,
  getGamblingLocationIds, addGamblingLocation, removeGamblingLocation, isGamblingLocation,
  getWorldAiName, setWorldAiName, getMudAiName, setMudAiName,
  getSafetyAiName, setSafetyAiName,
  getModFeedChannelId, setModFeedChannelId, getVoiceName,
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

describe('onboarding config', () => {
  it('starter balance defaults to 1000 and persists', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getStarterBalance(db)).toBe(1000);
    setStarterBalance(db, 500);
    expect(getStarterBalance(db)).toBe(500);
  });

  it('orientation channel is unset until configured', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getOrientationChannelId(db)).toBeUndefined();
    setOrientationChannelId(db, '123');
    expect(getOrientationChannelId(db)).toBe('123');
  });

  it('trait options have defaults and persist overrides', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getTraitOptions(db, 'pronouns')).toContain('they/them');
    expect(getTraitOptions(db, 'demeanor').length).toBeGreaterThan(0);
    setTraitOptions(db, 'origin', ['Voidborn', 'Terran']);
    expect(getTraitOptions(db, 'origin')).toEqual(['Voidborn', 'Terran']);
  });
});

describe('economy config', () => {
  it('defaults and persists the numeric knobs', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getHouseEdge(db)).toBe(0.05);
    expect(getDripAmount(db)).toBe(5);
    expect(getDripCapPerWindow(db)).toBe(50);
    expect(getDripWindowSeconds(db)).toBe(3600);
    setHouseEdge(db, 0.1); setDripAmount(db, 3); setDripCapPerWindow(db, 30); setDripWindowSeconds(db, 600);
    expect(getHouseEdge(db)).toBe(0.1);
    expect(getDripAmount(db)).toBe(3);
    expect(getDripCapPerWindow(db)).toBe(30);
    expect(getDripWindowSeconds(db)).toBe(600);
  });

  it('manages the gambling location list', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getGamblingLocationIds(db)).toEqual([]);
    expect(isGamblingLocation(db, 'orass-hall')).toBe(false);
    addGamblingLocation(db, 'orass-hall');
    addGamblingLocation(db, 'orass-hall'); // dedupe
    expect(getGamblingLocationIds(db)).toEqual(['orass-hall']);
    expect(isGamblingLocation(db, 'orass-hall')).toBe(true);
    expect(isGamblingLocation(db, null)).toBe(false);
    removeGamblingLocation(db, 'orass-hall');
    expect(isGamblingLocation(db, 'orass-hall')).toBe(false);
  });
});

describe('AI identity config', () => {
  it('defaults world AI name to The Curious and persists', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getWorldAiName(db)).toBe('The Curious');
    setWorldAiName(db, 'Aletheia');
    expect(getWorldAiName(db)).toBe('Aletheia');
  });

  it('mud voice defaults to The Order, independent of the world voice', () => {
    const db = new Database(':memory:');
    applySchema(db);
    setWorldAiName(db, 'Aletheia');
    expect(getMudAiName(db)).toBe('The Order');
    expect(getVoiceName(db, 'mud')).toBe('The Order');
    setMudAiName(db, 'Vox');
    expect(getMudAiName(db)).toBe('Vox');
    expect(getVoiceName(db, 'mud')).toBe('Vox');
    expect(getVoiceName(db)).toBe('Aletheia');
  });

  it('safety voice defaults to The Safety and persists', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getSafetyAiName(db)).toBe('The Safety');
    setSafetyAiName(db, 'Warden');
    expect(getSafetyAiName(db)).toBe('Warden');
  });

  it('mod feed channel is unset until configured', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getModFeedChannelId(db)).toBeUndefined();
    setModFeedChannelId(db, '123');
    expect(getModFeedChannelId(db)).toBe('123');
  });
});
