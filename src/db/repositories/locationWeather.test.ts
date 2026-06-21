import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import {
  getLocationWeather, listLocationWeather, setLocationWeather, setPinnedMessageId,
} from './locationWeather.js';
import { getPlanetClimate, setPlanetClimate } from './planetClimates.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('locationWeather repo', () => {
  it('sets and reads weather, defaulting pinned_message_id to null', () => {
    const db = freshDb();
    setLocationWeather(db, 'loc1', 'clear', 100);
    expect(getLocationWeather(db, 'loc1')).toEqual({
      location_id: 'loc1', condition: 'clear', since: 100, pinned_message_id: null,
    });
  });

  it('setLocationWeather preserves an existing pinned_message_id', () => {
    const db = freshDb();
    setLocationWeather(db, 'loc1', 'clear', 100);
    setPinnedMessageId(db, 'loc1', 'msg9');
    setLocationWeather(db, 'loc1', 'storm', 200);
    expect(getLocationWeather(db, 'loc1')).toMatchObject({ condition: 'storm', since: 200, pinned_message_id: 'msg9' });
  });

  it('lists all location weather rows', () => {
    const db = freshDb();
    setLocationWeather(db, 'a', 'clear', 1);
    setLocationWeather(db, 'b', 'rain', 1);
    expect(listLocationWeather(db)).toHaveLength(2);
  });
});

describe('planetClimates repo', () => {
  it('sets and reads a planet default biome', () => {
    const db = freshDb();
    expect(getPlanetClimate(db, 'abrogate')).toBeUndefined();
    setPlanetClimate(db, 'abrogate', 'desert');
    setPlanetClimate(db, 'abrogate', 'tundra'); // upsert
    expect(getPlanetClimate(db, 'abrogate')).toBe('tundra');
  });
});
