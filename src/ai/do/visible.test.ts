import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { VISIBLE_EVERY_MS, mayShowAct, visibleLine } from './visible.js';

describe('visible acts (2026-12-19)', () => {
  it('says each act in a short line that names no pronoun', () => {
    expect(visibleLine({ kind: 'look' }, 'Vael')).toBe('👀 Vael looks around');
    expect(visibleLine({ kind: 'look_at', target: 'Kestrel' }, 'Vael')).toBe('👁️ Vael looks Kestrel over');
    expect(visibleLine({ kind: 'check', what: 'inventory' }, 'Vael')).toBe('🎒 Vael rummages through a pack');
    expect(visibleLine({ kind: 'check', what: 'credits' }, 'Vael')).toBe('💳 Vael checks a credit chit');
    expect(visibleLine({ kind: 'check', what: 'map' }, 'Vael')).toBe('🗺️ Vael studies a map');
    expect(visibleLine({ kind: 'check', what: 'weather' }, 'Vael')).toBe('🌤️ Vael glances at the sky');
    expect(visibleLine({ kind: 'check', what: 'wanted' }, 'Vael')).toBe('📜 Vael scans the wanted notices');
    expect(visibleLine({ kind: 'check', what: 'cargo' }, 'Vael')).toBe('📦 Vael looks over a cargo manifest');
  });

  it('writes names as written, never as formatting or a link', () => {
    expect(visibleLine({ kind: 'look' }, 'Star*Child')).toBe('👀 Star\\*Child looks around');
    expect(visibleLine({ kind: 'look_at', target: '[x](https://e.com)' }, 'Vael')).toBe('👁️ Vael looks \\[x](https://e.com) over');
  });

  it('at most once per 10 minutes per player, per kind of act, per place; a look at someone counts per person', () => {
    const db = new Database(':memory:');
    const t = 1_000_000;
    expect(VISIBLE_EVERY_MS).toBe(10 * 60_000);
    expect(mayShowAct(db, 'u1', 'port', { kind: 'look' }, t)).toBe(true);
    expect(mayShowAct(db, 'u1', 'port', { kind: 'look' }, t + 60_000)).toBe(false);
    expect(mayShowAct(db, 'u1', 'port', { kind: 'check', what: 'map' }, t + 60_000)).toBe(true);
    expect(mayShowAct(db, 'u1', 'port', { kind: 'check', what: 'credits' }, t + 60_000)).toBe(true);
    expect(mayShowAct(db, 'u1', 'dock', { kind: 'look' }, t + 60_000)).toBe(true);
    expect(mayShowAct(db, 'u2', 'port', { kind: 'look' }, t + 60_000)).toBe(true);
    expect(mayShowAct(db, 'u1', 'port', { kind: 'look_at', target: 'vael' }, t)).toBe(true);
    expect(mayShowAct(db, 'u1', 'port', { kind: 'look_at', target: 'vael' }, t + 1000)).toBe(false);
    expect(mayShowAct(db, 'u1', 'port', { kind: 'look_at', target: 'doran' }, t + 1000)).toBe(true);
    expect(mayShowAct(db, 'u1', 'port', { kind: 'look' }, t + VISIBLE_EVERY_MS)).toBe(true);
    // Each server's database keeps its own.
    expect(mayShowAct(new Database(':memory:'), 'u1', 'port', { kind: 'look' }, t + 60_000)).toBe(true);
  });
});
