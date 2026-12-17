import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import {
  addSkill, gainFromExploring, gainFromLooking, getSkill, LOOK_GAINS_PER_DAY, lookGain, PERCEPTION_START, perceptionTier, pruneLookRecords,
} from './skills.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  createPlayer(db, { userId: 'u1', characterName: 'Derpy', species: 'human', locationId: 'dock', now: 0 });
  return db;
}
const DAY = Date.UTC(2026, 11, 17, 12);

describe('skills', () => {
  it('starts Perception at 10, adds points and keeps them within 0–100', () => {
    const db = world();
    expect(getSkill(db, 'u1', 'perception')).toBe(PERCEPTION_START);
    expect(addSkill(db, 'u1', 'perception', 5)).toBe(15);
    expect(addSkill(db, 'u1', 'perception', 500)).toBe(100);
    expect(addSkill(db, 'u1', 'perception', -500)).toBe(0);
  });

  it('names the tiers', () => {
    expect([0, 14, 15, 34, 35, 54, 55, 74, 75, 100].map((p) => perceptionTier(p))).toEqual([
      'Unobservant', 'Unobservant', 'Observant', 'Observant', 'Keen', 'Keen', 'Sharp', 'Sharp', 'Uncanny', 'Uncanny',
    ]);
  });

  it('gains less the higher it is', () => {
    expect([10, 50, 74, 75, 99, 100].map(lookGain)).toEqual([4, 2, 2, 1, 1, 0]);
  });
});

describe('gainFromLooking', () => {
  it('gains once per character per UTC day, at most 5 characters a day', () => {
    const db = world();
    expect(gainFromLooking(db, 'u1', 't1', DAY)).toBe(4);
    expect(gainFromLooking(db, 'u1', 't1', DAY + 1000)).toBe(0);
    let more = 0;
    for (let i = 2; i <= 10; i++) more += gainFromLooking(db, 'u1', `t${i}`, DAY) > 0 ? 1 : 0;
    expect(more).toBe(LOOK_GAINS_PER_DAY - 1);
    // The next day, the same character gains again.
    expect(gainFromLooking(db, 'u1', 't1', DAY + 86_400_000)).toBeGreaterThan(0);
  });

  it('forgets look records after two days, on the hourly prune too (explore records stay)', () => {
    const db = world();
    gainFromLooking(db, 'u1', 't1', DAY);
    pruneLookRecords(db, DAY + 2 * 86_400_000 - 1);
    expect(db.prepare("SELECT count(*) n FROM skill_gains").get()).toEqual({ n: 1 });
    pruneLookRecords(db, DAY + 2 * 86_400_000 + 1);
    expect(db.prepare("SELECT count(*) n FROM skill_gains").get()).toEqual({ n: 0 });
  });

  it('forgets look records after two days when someone looks (explore records stay)', () => {
    const db = world();
    gainFromLooking(db, 'u1', 't1', DAY);
    gainFromExploring(db, 'u1', 'dock', DAY);
    gainFromLooking(db, 'u1', 't2', DAY + 3 * 86_400_000);
    const rows = db.prepare('SELECT source, key FROM skill_gains ORDER BY source').all();
    expect(rows).toEqual([{ source: 'explore', key: 'dock' }, { source: 'look', key: 't2' }]);
  });
});

describe('gainFromExploring', () => {
  it('gives +1 the first time a character stands in a place, never again', () => {
    const db = world();
    expect(gainFromExploring(db, 'u1', 'dock', DAY)).toBe(1);
    expect(gainFromExploring(db, 'u1', 'dock', DAY + 99)).toBe(0);
    expect(gainFromExploring(db, 'u1', 'bar', DAY)).toBe(1);
    expect(getSkill(db, 'u1', 'perception')).toBe(PERCEPTION_START + 2);
  });

  it('gives nothing to someone without an active character', () => {
    const db = world();
    expect(gainFromExploring(db, 'nobody', 'dock', DAY)).toBe(0);
  });
});

describe('recordDiscovery sharpens Perception', () => {
  it('by 1 the first time a character stands somewhere (a /map or a return visit adds nothing)', async () => {
    const { recordDiscovery } = await import('./discovery.js');
    const db = world();
    recordDiscovery(db, 'u1', 'dock', DAY);
    recordDiscovery(db, 'u1', 'dock', DAY + 1);
    expect(getSkill(db, 'u1', 'perception')).toBe(PERCEPTION_START + 1);
  });
});
