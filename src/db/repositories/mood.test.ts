import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';
import { getMoodRow, upsertMood, getLastPlayAt, setLastPlayAt, getConsumableEffect, setConsumableEffect } from './mood.js';

describe('mood schema', () => {
  it('has player_mood defaulting bars to 50 and consumable_effects to 0', () => {
    const db = new Database(':memory:');
    applySchema(db);
    db.prepare("INSERT INTO player_mood (user_id) VALUES ('u1')").run();
    const m = db.prepare("SELECT * FROM player_mood WHERE user_id='u1'").get() as Record<string, number>;
    expect(m.happiness).toBe(50);
    expect(m.energy).toBe(50);
    expect(m.comfort).toBe(50);
    expect(m.sociability).toBe(50);
    expect(m.last_play_at).toBe(0);
    db.prepare("INSERT INTO consumable_effects (item_id) VALUES ('bread')").run();
    const e = db.prepare("SELECT * FROM consumable_effects WHERE item_id='bread'").get() as Record<string, number>;
    expect(e.d_happiness).toBe(0);
    expect(e.d_energy).toBe(0);
  });
});

describe('mood repository', () => {
  it('defaults an absent mood row to 50s without inserting, and upserts bars', () => {
    const db = new Database(':memory:');
    applySchema(db);
    const d = getMoodRow(db, 'u1');
    expect(d).toMatchObject({ happiness: 50, energy: 50, comfort: 50, sociability: 50, last_play_at: 0 });
    expect(db.prepare('SELECT COUNT(*) c FROM player_mood').get()).toMatchObject({ c: 0 }); // not inserted
    upsertMood(db, 'u1', { happiness: 70, energy: 40, comfort: 85, sociability: 25 });
    expect(getMoodRow(db, 'u1')).toMatchObject({ happiness: 70, energy: 40, comfort: 85, sociability: 25 });
    setLastPlayAt(db, 'u1', 1234);
    expect(getLastPlayAt(db, 'u1')).toBe(1234);
    expect(getMoodRow(db, 'u1').happiness).toBe(70); // last_play update preserves bars
  });

  it('gets/sets consumable effects', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getConsumableEffect(db, 'bread')).toBeUndefined();
    setConsumableEffect(db, 'bread', { d_happiness: 8, d_energy: 3, d_comfort: 0, d_sociability: 0 });
    expect(getConsumableEffect(db, 'bread')).toMatchObject({ d_happiness: 8, d_energy: 3 });
  });
});
