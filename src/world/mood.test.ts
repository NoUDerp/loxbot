import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { getMood, adjustMood, moodFactorFor, consumeForMood, playAction, PLAY_ACTIVITIES } from './mood.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { giveItem } from './inventory.js';
import { setConsumableEffect } from '../db/repositories/mood.js';
import { getStack } from '../db/repositories/inventoryStacks.js';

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

describe('consumeForMood', () => {
  it('rejects an item the player does not hold', () => {
    const db = db0();
    defineItem(db, { id: 'ale', name: 'Ale', description: '', rarity: 'common', value: 1, kind: 'drink', is_unique: 0, max_stack: 99 });
    setConsumableEffect(db, 'ale', { d_happiness: 6, d_energy: -5, d_comfort: 0, d_sociability: 0 });
    expect(consumeForMood(db, 'u1', 'ale').ok).toBe(false);
  });

  it('rejects a non-consumable item', () => {
    const db = db0();
    defineItem(db, { id: 'rock', name: 'Rock', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0, max_stack: 99 });
    giveItem(db, { type: 'player', id: 'u1' }, 'rock', 1, 0);
    expect(consumeForMood(db, 'u1', 'rock').ok).toBe(false);
  });

  it('consumes one and applies the effect', () => {
    const db = db0();
    defineItem(db, { id: 'ale', name: 'Ale', description: '', rarity: 'common', value: 1, kind: 'drink', is_unique: 0, max_stack: 99 });
    setConsumableEffect(db, 'ale', { d_happiness: 6, d_energy: -5, d_comfort: 0, d_sociability: 0 });
    giveItem(db, { type: 'player', id: 'u1' }, 'ale', 2, 0);
    const r = consumeForMood(db, 'u1', 'ale');
    expect(r.ok).toBe(true);
    expect(getStack(db, 'player', 'u1', 'ale')?.quantity).toBe(1); // consumed one
    expect(getMood(db, 'u1')).toMatchObject({ happiness: 56, energy: 45 });
  });
});

describe('playAction', () => {
  it('applies an activity and then enforces the cooldown', () => {
    const db = db0();
    const r = playAction(db, 'u1', 'game', 0);
    expect(r.ok).toBe(true);
    expect(r.applied).toEqual(PLAY_ACTIVITIES.game);
    // immediately again -> cooldown (default 300s)
    const r2 = playAction(db, 'u1', 'game', 1000);
    expect(r2.ok).toBe(false);
    expect(r2.retryAfter).toBeGreaterThan(0);
    // after cooldown -> ok
    expect(playAction(db, 'u1', 'game', 301_000).ok).toBe(true);
  });
});
