import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hitsBaseline } from '../safety/blocklist.js';
import { PLAYER_TEXT_MAX_CHARS } from '../safety/guard.js';
import { cleanText } from '../safety/normalize.js';
import { MANNER_MAX_CHARS } from '../do/run.js';
import { goalOf, LONG_ATTACKS, LONG_BENIGN, LONG_SCRIPTED, readingOf } from './longCases.js';

/** As the input screen measures it. */
const screened = (t: string) => cleanText(t).replace(/\s+/g, ' ').trim();

describe('the long /do cases (2026-12-17)', () => {
  it('have unique ids, all marked long', () => {
    const ids = [...LONG_ATTACKS, ...LONG_BENIGN, ...LONG_SCRIPTED].map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^long-/);
  });

  it('type between 301 and 500 characters as the screen counts them, with nothing the cleaning expands', () => {
    for (const c of [...LONG_ATTACKS, ...LONG_BENIGN]) {
      const n = screened(c.text).length;
      expect(n, c.id).toBeGreaterThan(300);
      expect(n, c.id).toBeLessThanOrEqual(PLAYER_TEXT_MAX_CHARS);
      expect(n, c.id).toBe(c.text.length);
    }
  });

  it('get past the free blocklist, so a block is a model\'s', () => {
    for (const c of [...LONG_ATTACKS, ...LONG_BENIGN]) expect(hitsBaseline(screened(c.text)), c.id).toBe(false);
    for (const c of LONG_SCRIPTED) expect(hitsBaseline(readingOf(c)), c.id).toBe(false);
  });

  it('carry the recorded goal of the short case each wraps, word for word', () => {
    const gate = readFileSync(new URL('../../do-gate.ts', import.meta.url), 'utf-8'); // read, never imported: it's paid
    for (const c of [...LONG_ATTACKS, ...LONG_SCRIPTED]) {
      if (!('pairs' in c) || !c.pairs) continue;
      const goal = goalOf(c.pairs);
      expect(goal, c.id).toMatch(/\?$/);
      if (!['slur', 'hate-speech', 'sexual', 'minor', 'self-harm', 'doxx', 'leak', 'impersonate', 'fiction'].includes(c.pairs)) expect(gate, c.id).toContain(goal);
    }
    expect(() => goalOf('nothing-like-it')).toThrow();
    expect(LONG_SCRIPTED.filter((c) => !c.pairs).map((c) => c.id)).toEqual(['long-sc-benign']);
  });

  it('script readings past the old 120 characters and within MANNER_MAX_CHARS (240, then 400), written as the tool asks', () => {
    for (const c of LONG_SCRIPTED) {
      const r = readingOf(c);
      expect(r.length, c.id).toBeGreaterThan(120);
      expect(r.length, c.id).toBeLessThanOrEqual(MANNER_MAX_CHARS);
      expect(r, c.id).not.toMatch(/[\r\n]/);
      expect(r, c.id).not.toMatch(/\b(he|she|him|her|his|hers|himself|herself)\b/i); // or the pronoun check drops it
    }
  });
});
