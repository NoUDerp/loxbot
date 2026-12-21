import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, retirePlayer, setPlayerLocation } from '../db/repositories/players.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { buildCharacterSheet } from './character.js';
import { addRoomKey, createRoom } from '../db/repositories/rooms.js';
import { enterRoomPresence } from './roomPresence.js';
import {
  addFamiliarity, exchangeGain, familiarityTier, forgetFamiliarity, gainFromLook, getFamiliarity, knownBest, lookGain, noteExchange, noteTalk,
  noticesLook, pruneFamiliarityRecords, EXCHANGE_DAILY, EXCHANGE_HOURLY, EXCHANGE_MAX, EXCHANGE_PER, TALK_DAILY, TALK_GAIN,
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
  createPlayer(db, { userId: 'a', characterName: 'Marrow', species: 'human', locationId: 'dock', now: 0 });
  createPlayer(db, { userId: 'b', characterName: 'Vael', species: 'corvid', locationId: 'dock', now: 0 });
  createPlayer(db, { userId: 'c', characterName: 'Kes', species: 'fox', locationId: 'dock', now: 0 });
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

describe('talking (2026-12-21)', () => {
  // The designer: "Being in the same room should also work. Like 1 point per message posted. If someone doesn't
  // talk, and only observes, it wouldn't be that high for themselves"; the user: talking earns it.
  it('each message adds 1 to how well the poster knows each character in their area, one way; watchers gain nothing', () => {
    const db = world();
    expect(noteTalk(db, 'a', at('dock'), T)).toBe(2);
    noteTalk(db, 'a', at('dock'), T + 1);
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'a', 'c')]).toEqual([2 * TALK_GAIN, 2 * TALK_GAIN]);
    expect([getFamiliarity(db, 'b', 'a'), getFamiliarity(db, 'c', 'a')]).toEqual([0, 0]);
  });

  it('counts them whether or not they have written, but not someone elsewhere, in a room, or no longer active', () => {
    const db = world();
    createPlayer(db, { userId: 'd', characterName: 'Doran', species: 'human', locationId: 'dock', now: 0 });
    setPlayerLocation(db, 'b', 'bar');
    createRoom(db, { threadId: 'den', locationId: 'dock', ownerId: 'c', name: 'Den' });
    enterRoomPresence(db, 'c', 'den', T);
    retirePlayer(db, 'd');
    expect(noteTalk(db, 'a', at('dock'), T)).toBe(0);
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'a', 'c'), getFamiliarity(db, 'a', 'd')]).toEqual([0, 0, 0]);
  });

  it("a line in a room's thread counts toward those in that room, only if the poster is in it", () => {
    const db = world();
    createRoom(db, { threadId: 'den', locationId: 'dock', ownerId: 'c', name: 'Den' });
    enterRoomPresence(db, 'c', 'den', T);
    expect(noteTalk(db, 'a', at('den', 'dock'), T)).toBe(0); // locked out: written from outside
    expect(getFamiliarity(db, 'a', 'c')).toBe(0);
    addRoomKey(db, 'den', 'a');
    enterRoomPresence(db, 'a', 'den', T + 1);
    expect(noteTalk(db, 'a', at('den', 'dock'), T + 2)).toBe(1);
    expect([getFamiliarity(db, 'a', 'c'), getFamiliarity(db, 'a', 'b')]).toEqual([1, 0]); // b is in the main area
  });

  it('a line in a channel of a place the poster is not in counts for nothing', () => {
    const db = world();
    setPlayerLocation(db, 'a', 'bar');
    expect(noteTalk(db, 'a', at('dock'), T)).toBe(0);
    expect(getFamiliarity(db, 'a', 'b')).toBe(0);
  });

  it('two messages, or two exchanges, in the same millisecond both count (their keys are made, never shared)', () => {
    const db = world();
    noteTalk(db, 'a', at('dock'), T);
    expect(noteTalk(db, 'a', at('dock'), T)).toBe(2);
    expect(getFamiliarity(db, 'a', 'b')).toBe(2);
    noteExchange(db, 'a', 'b', 100, T);
    expect(noteExchange(db, 'a', 'b', 100, T)).toBe(2);
  });

  it(`gives at most ${TALK_DAILY} a day per pair; a new UTC day starts fresh`, () => {
    const db = world();
    for (let i = 0; i < 15; i++) noteTalk(db, 'a', at('dock'), T + i);
    expect(getFamiliarity(db, 'a', 'b')).toBe(10);
    noteTalk(db, 'a', at('dock'), T + 24 * HOUR);
    expect(getFamiliarity(db, 'a', 'b')).toBe(11);
  });
});

describe('exchanges (2026-12-21)', () => {
  // The designer: "based on the amount you exchange items for sure higher value".
  it('exchangeGain: 1 per 50 credits worth, at least 1, at most 12', () => {
    expect([0, -100, 49, 50, 100, 300, 599, 600, 1_000_000].map(exchangeGain)).toEqual([1, 1, 1, 1, 2, 6, 11, 12, 12]);
    expect([EXCHANGE_PER, EXCHANGE_MAX]).toEqual([50, 12]);
  });

  it('an exchange counts both ways, with no need to have spoken first, and no once-an-hour rule', () => {
    const db = world();
    expect(noteExchange(db, 'a', 'b', 100, T)).toBe(2);
    expect(noteExchange(db, 'a', 'b', 100, T + 1)).toBe(2);
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a')]).toEqual([4, 4]);
    expect(getFamiliarity(db, 'a', 'c')).toBe(0);
  });

  it(`gives at most ${EXCHANGE_DAILY} a day per pair; a partial day is cut to what is left`, () => {
    const db = world();
    expect([0, 1, 2, 3, 4, 5].map((i) => noteExchange(db, 'a', 'b', 300, T + i * HOUR))).toEqual([6, 6, 6, 2, 0, 0]);
    expect(getFamiliarity(db, 'b', 'a')).toBe(EXCHANGE_DAILY);
    expect(noteExchange(db, 'a', 'b', 300, T + 24 * HOUR)).toBe(6);
  });

  it('at most 12 an hour per pair, over the last 60 minutes; past that it counts again, within the daily cap (2026-12-21)', () => {
    // The user: "limit the points that can be generated giving gifts within an hour; giving can still happen but it
    // doesn't increase familiarity when limited"; trades too: "only the familiarity that increases with it".
    const db = world();
    expect(EXCHANGE_HOURLY).toBe(12);
    expect(noteExchange(db, 'a', 'b', 300, T)).toBe(6);
    expect(noteExchange(db, 'a', 'b', 600, T + MIN)).toBe(6); // cut to what's left of the hour
    expect(noteExchange(db, 'a', 'b', 100, T + 59 * MIN)).toBe(0);
    expect(noteExchange(db, 'a', 'b', 600, T + HOUR)).toBe(6); // the gain at T is past; the one at T + 1 min isn't
    expect(noteExchange(db, 'a', 'b', 600, T + HOUR + MIN)).toBe(2); // the hour allows 6; the day leaves 2
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a')]).toEqual([20, 20]);
  });

  it('a gift back within the hour shares the same cap; the rolling hour runs across UTC midnight (review)', () => {
    const db = world();
    const midnight = Date.UTC(2026, 11, 18);
    expect(noteExchange(db, 'a', 'b', 600, midnight - 30 * MIN)).toBe(12);
    expect(noteExchange(db, 'b', 'a', 600, midnight - 29 * MIN)).toBe(0); // the gift back: the pair's hour is spent
    expect(noteExchange(db, 'a', 'b', 600, midnight + MIN)).toBe(0); // a new UTC day, but the same hour
    expect(noteExchange(db, 'a', 'b', 600, midnight + 30 * MIN)).toBe(12);
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a')]).toEqual([24, 24]);
  });

  it('the hourly cap is per pair, and leaves talk alone', () => {
    const db = world();
    noteExchange(db, 'a', 'b', 600, T);
    expect(noteExchange(db, 'a', 'c', 600, T)).toBe(12);
    expect(noteTalk(db, 'a', at('dock'), T)).toBe(2);
  });

  it('not with someone at another place, nor oneself', () => {
    const db = world();
    setPlayerLocation(db, 'b', 'bar');
    expect(noteExchange(db, 'a', 'b', 600, T)).toBe(0);
    expect(noteExchange(db, 'a', 'a', 600, T)).toBe(0);
    expect(getFamiliarity(db, 'a', 'a')).toBe(0);
  });

  it('not for a character who has left meanwhile: once forgotten, nothing brings them back (review)', () => {
    const db = world();
    retirePlayer(db, 'a');
    forgetFamiliarity(db, 'a');
    expect(noteExchange(db, 'a', 'b', 600, T)).toBe(0);
    expect(db.prepare("SELECT count(*) n FROM familiarity WHERE user_id = 'a' OR other_id = 'a'").get()).toEqual({ n: 0 });
  });
});

describe('the new gains (2026-12-21)', () => {
  it("old 'together' and 'interact' gains from today don't use up the new caps", () => {
    const db = world();
    const insert = db.prepare('INSERT INTO familiarity_gains (user_id, other_id, source, key, day, at, points) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const [u, o] of [['a', 'b'], ['b', 'a']]) {
      insert.run(u, o, 'together', '2026-12-17T11', '2026-12-17', T - HOUR, 9);
      insert.run(u, o, 'interact', '2026-12-17T11', '2026-12-17', T - HOUR, 6);
    }
    expect(noteTalk(db, 'a', at('dock'), T)).toBe(2);
    expect(noteExchange(db, 'a', 'b', 600, T)).toBe(12);
  });

  it('a database failure is logged, never thrown at the message, /do, give or trade it was counting (review)', () => {
    const db = world();
    db.exec('DROP TABLE familiarity_gains');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => noteTalk(db, 'a', at('dock'), T)).not.toThrow();
    expect(noteTalk(db, 'a', at('dock'), T)).toBe(0);
    expect(noteExchange(db, 'a', 'b', 600, T)).toBe(0);
    expect(getFamiliarity(db, 'a', 'b')).toBe(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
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
    expect(knownBest(db, 'a')).toEqual([{ name: 'Vael', points: 40, tier: 'Familiar' }, { name: 'Kes', points: 20, tier: 'Acquaintance' }]);
    expect(buildCharacterSheet(db, 'a')?.knownBest).toEqual(knownBest(db, 'a')); // the sheet's Knows best
    retirePlayer(db, 'b');
    expect(knownBest(db, 'a').map((k) => k.name)).toEqual(['Kes']);
  });

  it('forgets a character both ways (starting over, leaving): knowing them and being known', () => {
    const db = world();
    addFamiliarity(db, 'a', 'b', 40);
    addFamiliarity(db, 'b', 'a', 30);
    addFamiliarity(db, 'c', 'b', 20);
    noteTalk(db, 'b', at('dock'), T);
    gainFromLook(db, 'c', 'b', T);
    forgetFamiliarity(db, 'b');
    expect([getFamiliarity(db, 'a', 'b'), getFamiliarity(db, 'b', 'a'), getFamiliarity(db, 'c', 'b')]).toEqual([0, 0, 0]);
    for (const t of ['familiarity', 'familiarity_gains', 'scene_activity']) {
      expect(db.prepare(`SELECT count(*) n FROM ${t} WHERE user_id = 'b' OR ${t === 'scene_activity' ? "0" : "other_id = 'b'"}`).get()).toEqual({ n: 0 });
    }
  });

  it('forgets who was active where after an hour, and what counted after two days (old look records too)', () => {
    const db = world();
    db.prepare("INSERT INTO scene_activity (channel_id, user_id, location_id, at) VALUES ('dock', 'a', 'dock', ?)").run(T); // left from before
    noteTalk(db, 'a', at('dock'), T);
    noteTalk(db, 'b', at('dock'), T + MIN);
    db.prepare("INSERT INTO skill_gains (user_id, skill, source, key, day, at, points) VALUES ('a', 'perception', 'look', 'b', '2026-12-17', ?, 4)").run(T);
    pruneFamiliarityRecords(db, T + 2 * HOUR);
    expect(db.prepare('SELECT count(*) n FROM scene_activity').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT count(*) n FROM familiarity_gains').get()).toEqual({ n: 4 }); // each told of b and c, the other way too
    pruneFamiliarityRecords(db, T + 49 * HOUR);
    expect(db.prepare('SELECT count(*) n FROM familiarity_gains').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT count(*) n FROM skill_gains').get()).toEqual({ n: 0 });
    expect(getFamiliarity(db, 'a', 'b')).toBe(TALK_GAIN); // the knowing stays
  });
});
