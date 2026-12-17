import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, retirePlayer, setPlayerLocation } from '../db/repositories/players.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { buildCharacterSheet } from './character.js';
import {
  addFamiliarity, familiarityTier, forgetFamiliarity, gainFromLook, getFamiliarity, knownBest, lookGain, noteActivity, noteInteraction,
  noticesLook, pruneFamiliarityRecords, INTERACT_DAILY, TOGETHER_DAILY, TOGETHER_MS,
} from './familiarity.js';

/**
 * The user (2026-12-17): "the more interactions or time spent together results
 * in better perception of the other player, then look reveals more essentially
 * when you get to know somebody" — per pair only, no general skill.
 */
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  for (const id of ['dock', 'bar']) upsertLocation(db, { id, planet: 'retaw', place: id, name: id, now: 0 });
  createPlayer(db, { userId: 'a', characterName: 'Derpy', species: 'human', locationId: 'dock', now: 0 });
  createPlayer(db, { userId: 'b', characterName: 'Vael', species: 'corvid', locationId: 'dock', now: 0 });
  createPlayer(db, { userId: 'c', characterName: 'Loxen', species: 'fox', locationId: 'dock', now: 0 });
  return db;
}
const T = Date.UTC(2026, 11, 17, 12);
const MIN = 60_000;
const HOUR = 60 * MIN;
const at = (channelId: string, locationId = channelId) => ({ channelId, locationId });

describe('familiarity', () => {
  it('starts at 0 (strangers), one way per pair, and stays within 0–100', () => {
    const db = world();
    expect(getFamiliarity(db, 'a', 'b')).toBe(0);
    expect(addFamiliarity(db, 'a', 'b', 30)).toBe(30);
    expect(getFamiliarity(db, 'b', 'a')).toBe(0);
    expect(addFamiliarity(db, 'a', 'b', 500)).toBe(100);
  });

  it('names the tiers, at the thresholds /look reads', () => {
    expect([0, 14, 15, 34, 35, 54, 55, 74, 75, 100].map(familiarityTier)).toEqual([
      'Stranger', 'Stranger', 'Acquaintance', 'Acquaintance', 'Familiar', 'Familiar', 'Well known', 'Well known', 'Known inside out', 'Known inside out',
    ]);
  });
});

describe('time together', () => {
  it('two characters active in the same channel within 15 minutes come to know each other, both ways, once an hour', () => {
    const db = world();
    noteActivity(db, 'a', at('dock'), T);
    expect(getFamiliarity(db, 'a', 'b')).toBe(0); // alone so far
    noteActivity(db, 'b', at('dock'), T + 5 * MIN);
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a')]).toEqual([3, 3]);
    noteActivity(db, 'a', at('dock'), T + 10 * MIN); // the same hour: nothing more
    expect(getFamiliarity(db, 'a', 'b')).toBe(3);
    noteActivity(db, 'a', at('dock'), T + HOUR);
    noteActivity(db, 'b', at('dock'), T + HOUR + MIN);
    expect(getFamiliarity(db, 'a', 'b')).toBe(6);
    expect(getFamiliarity(db, 'a', 'c')).toBe(0); // c was there but said nothing
  });

  it('not with someone last active over 15 minutes ago, in another channel (a private room), or gone elsewhere', () => {
    const db = world();
    noteActivity(db, 'b', at('dock'), T);
    noteActivity(db, 'a', at('dock'), T + TOGETHER_MS + 1);
    expect(getFamiliarity(db, 'a', 'b')).toBe(0);
    noteActivity(db, 'c', at('room-thread', 'dock'), T + TOGETHER_MS + 2);
    expect(getFamiliarity(db, 'a', 'c')).toBe(0);
    noteActivity(db, 'b', at('dock'), T + 2 * HOUR);
    setPlayerLocation(db, 'b', 'bar');
    noteActivity(db, 'a', at('dock'), T + 2 * HOUR + MIN);
    expect(getFamiliarity(db, 'a', 'b')).toBe(0);
  });

  it('a line in a channel of a place the character is not in counts for nothing, and is not remembered', () => {
    const db = world();
    noteActivity(db, 'b', at('dock'), T);
    setPlayerLocation(db, 'a', 'bar');
    noteActivity(db, 'a', at('dock'), T + MIN);
    expect(getFamiliarity(db, 'a', 'b')).toBe(0);
    expect(db.prepare("SELECT count(*) n FROM scene_activity WHERE user_id = 'a'").get()).toEqual({ n: 0 });
  });

  it(`gives at most ${TOGETHER_DAILY} a day per pair`, () => {
    const db = world();
    for (let h = 0; h < 10; h++) {
      noteActivity(db, 'a', at('dock'), T - 11 * HOUR + h * HOUR);
      noteActivity(db, 'b', at('dock'), T - 11 * HOUR + h * HOUR + MIN);
    }
    expect(getFamiliarity(db, 'a', 'b')).toBe(TOGETHER_DAILY);
  });
});

describe('interactions', () => {
  it('a give, a trade or a /do naming them: +2 both ways, once an hour', () => {
    const db = world();
    noteActivity(db, 'b', at('dock'), T);
    expect(noteInteraction(db, 'a', 'b', T + MIN)).toBe(2);
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a')]).toEqual([2, 2]);
    expect(noteInteraction(db, 'a', 'b', T + 2 * MIN)).toBe(0);
  });

  it("can't be farmed alone: the other must have been active in that place lately, unless they agreed (a trade)", () => {
    const db = world();
    expect(noteInteraction(db, 'a', 'b', T)).toBe(0);
    noteActivity(db, 'b', at('room-thread', 'dock'), T); // anywhere in the place counts
    expect(noteInteraction(db, 'a', 'b', T + MIN)).toBe(2);
    expect(noteInteraction(db, 'a', 'c', T, { agreed: true })).toBe(2);
    noteActivity(db, 'b', at('dock'), T + 2 * HOUR);
    setPlayerLocation(db, 'b', 'bar');
    expect(noteInteraction(db, 'a', 'b', T + 2 * HOUR + MIN)).toBe(0);
  });

  it('not for a character who has left meanwhile: once forgotten, nothing brings them back (review)', () => {
    const db = world();
    noteActivity(db, 'b', at('dock'), T);
    retirePlayer(db, 'a');
    forgetFamiliarity(db, 'a');
    expect(noteInteraction(db, 'a', 'b', T + MIN)).toBe(0);
    expect(db.prepare("SELECT count(*) n FROM familiarity WHERE user_id = 'a' OR other_id = 'a'").get()).toEqual({ n: 0 });
  });

  it('a database failure is logged, never thrown at the message, /do, give or trade it was counting (review)', () => {
    const db = world();
    db.exec('DROP TABLE scene_activity');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => noteActivity(db, 'a', at('dock'), T)).not.toThrow();
    expect(noteInteraction(db, 'a', 'b', T, { agreed: true })).toBe(2); // the trade's count needs no activity
    db.exec('DROP TABLE familiarity_gains');
    expect(noteInteraction(db, 'a', 'b', T + HOUR, { agreed: true })).toBe(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it(`gives at most ${INTERACT_DAILY} a day per pair`, () => {
    const db = world();
    for (let h = 0; h < 10; h++) noteInteraction(db, 'a', 'b', T - 11 * HOUR + h * HOUR, { agreed: true });
    expect(getFamiliarity(db, 'a', 'b')).toBe(INTERACT_DAILY);
  });
});

describe('looks', () => {
  it('the first look at someone in a UTC day teaches the looker, not the one looked at; less as it rises', () => {
    const db = world();
    expect(gainFromLook(db, 'a', 'b', T)).toBe(4);
    expect(gainFromLook(db, 'a', 'b', T + HOUR)).toBe(0);
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a')]).toEqual([4, 0]);
    expect(gainFromLook(db, 'a', 'c', T)).toBe(4); // no limit on how many people a day
    expect(gainFromLook(db, 'a', 'b', T + 24 * HOUR)).toBe(4);
    expect([0, 50, 74, 75, 99, 100].map(lookGain)).toEqual([4, 2, 2, 1, 1, 0]);
  });

  it('is noticed by someone who knows the looker better than the looker knows them; strangers notice nothing', () => {
    const db = world();
    expect(noticesLook(db, 'a', 'b')).toBe(false);
    addFamiliarity(db, 'b', 'a', 10);
    expect(noticesLook(db, 'a', 'b')).toBe(true);
    addFamiliarity(db, 'a', 'b', 10);
    expect(noticesLook(db, 'a', 'b')).toBe(false);
  });
});

describe('knownBest, forgetting and pruning', () => {
  it('lists the characters someone knows best, active ones only', () => {
    const db = world();
    addFamiliarity(db, 'a', 'b', 40);
    addFamiliarity(db, 'a', 'c', 20);
    expect(knownBest(db, 'a')).toEqual([{ name: 'Vael', points: 40, tier: 'Familiar' }, { name: 'Loxen', points: 20, tier: 'Acquaintance' }]);
    expect(buildCharacterSheet(db, 'a')?.knownBest).toEqual(knownBest(db, 'a')); // the sheet's Knows best
    retirePlayer(db, 'b');
    expect(knownBest(db, 'a').map((k) => k.name)).toEqual(['Loxen']);
  });

  it('forgets a character both ways (starting over, leaving): knowing them and being known', () => {
    const db = world();
    addFamiliarity(db, 'a', 'b', 40);
    addFamiliarity(db, 'b', 'a', 30);
    addFamiliarity(db, 'c', 'b', 20);
    noteActivity(db, 'b', at('dock'), T);
    gainFromLook(db, 'c', 'b', T);
    forgetFamiliarity(db, 'b');
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a'), getFamiliarity(db, 'c', 'b')]).toEqual([0, 0, 0]);
    for (const t of ['familiarity', 'familiarity_gains', 'scene_activity']) {
      expect(db.prepare(`SELECT count(*) n FROM ${t} WHERE user_id = 'b' OR ${t === 'scene_activity' ? "0" : "other_id = 'b'"}`).get()).toEqual({ n: 0 });
    }
  });

  it('forgets who was active where after an hour, and what counted after two days (old look records too)', () => {
    const db = world();
    noteActivity(db, 'a', at('dock'), T);
    noteActivity(db, 'b', at('dock'), T + MIN);
    db.prepare("INSERT INTO skill_gains (user_id, skill, source, key, day, at, points) VALUES ('a', 'perception', 'look', 'b', '2026-12-17', ?, 4)").run(T);
    pruneFamiliarityRecords(db, T + 2 * HOUR);
    expect(db.prepare('SELECT count(*) n FROM scene_activity').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT count(*) n FROM familiarity_gains').get()).toEqual({ n: 2 });
    pruneFamiliarityRecords(db, T + 49 * HOUR);
    expect(db.prepare('SELECT count(*) n FROM familiarity_gains').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT count(*) n FROM skill_gains').get()).toEqual({ n: 0 });
    expect(getFamiliarity(db, 'a', 'b')).toBe(3); // the knowing stays
  });
});
