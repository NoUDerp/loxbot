import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../schema.js';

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
