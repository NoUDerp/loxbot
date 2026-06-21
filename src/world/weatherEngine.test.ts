import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setBiomeCondition, setTransition } from '../db/repositories/biomes.js';
import { initialCondition, nextCondition } from './weather.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  setBiomeCondition(db, 'desert', 'clear', 3);   // weights: clear=3, sandstorm=1 (total 4)
  setBiomeCondition(db, 'desert', 'sandstorm', 1);
  return db;
}

describe('initialCondition', () => {
  it('weighted-picks from biome base weights', () => {
    const db = world();
    // rng 0.0 -> first bucket (clear, weight 3 covers [0,0.75)); 0.9 -> sandstorm
    expect(initialCondition(db, 'desert', () => 0.0)).toBe('clear');
    expect(initialCondition(db, 'desert', () => 0.9)).toBe('sandstorm');
  });
  it('returns null for a biome with no conditions', () => {
    const db = world();
    expect(initialCondition(db, 'void', () => 0.5)).toBeNull();
  });
});

describe('nextCondition', () => {
  it('uses transition weights from the current condition when present', () => {
    const db = world();
    setTransition(db, 'desert', 'clear', 'clear', 1);     // [0,0.5)
    setTransition(db, 'desert', 'clear', 'sandstorm', 1); // [0.5,1)
    expect(nextCondition(db, 'desert', 'clear', () => 0.1)).toBe('clear');
    expect(nextCondition(db, 'desert', 'clear', () => 0.6)).toBe('sandstorm');
  });
  it('falls back to base weights when no transitions for the current condition', () => {
    const db = world(); // no transitions defined
    expect(nextCondition(db, 'desert', 'clear', () => 0.0)).toBe('clear');
    expect(nextCondition(db, 'desert', 'clear', () => 0.9)).toBe('sandstorm');
  });
});
