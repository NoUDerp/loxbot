import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setWorldAiName } from '../db/repositories/config.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { getNarrationUsage, setNarrationDailyCap, setNarrationEnabled, type NarrationRequest } from './narration.js';
import { narrate, settingFor } from './narrator.js';
import type { Completer } from './claudeClient.js';

function freshDb(enabled = true) {
  const db = new Database(':memory:');
  applySchema(db);
  setNarrationEnabled(db, enabled);
  return db;
}

const arrival: NarrationRequest = { kind: 'arrival', canonical: '*Vael arrives.*', keep: ['Vael'] };
const NOW = Date.UTC(2026, 11, 12, 10);

function stub(reply: string | null): Completer & { calls: { system: string; user: string }[] } {
  const calls: { system: string; user: string }[] = [];
  const fn = (async (system: string, user: string) => {
    calls.push({ system, user });
    return reply;
  }) as Completer & { calls: typeof calls };
  fn.calls = calls;
  return fn;
}

describe('narrate', () => {
  it('returns the validated narration when enabled', async () => {
    const db = freshDb();
    setWorldAiName(db, 'The Curious');
    const c = stub('Vael slips into the plaza, rain beading on their coat.');
    expect(await narrate(db, arrival, c, NOW)).toBe('Vael slips into the plaza, rain beading on their coat.');
    expect(c.calls[0].system).toContain('You are The Curious');
  });

  it('does not call the model when narration is off', async () => {
    const db = freshDb(false);
    const c = stub('Vael arrives in style.');
    expect(await narrate(db, arrival, c, NOW)).toBeNull();
    expect(c.calls).toHaveLength(0);
  });

  it('falls back when no API key is configured', async () => {
    expect(await narrate(freshDb(), arrival, null, NOW)).toBeNull();
  });

  it('does not call the model once the daily cap is spent', async () => {
    const db = freshDb();
    setNarrationDailyCap(db, 1);
    const c = stub('Vael arrives in style.');
    await narrate(db, arrival, c, NOW);
    expect(await narrate(db, arrival, c, NOW)).toBeNull();
    expect(c.calls).toHaveLength(1);
    expect(getNarrationUsage(db, NOW).count).toBe(1);
  });

  it('falls back when the reply fails validation or is empty', async () => {
    expect(await narrate(freshDb(), arrival, stub('A stranger arrives.'), NOW)).toBeNull();
    expect(await narrate(freshDb(), arrival, stub(null), NOW)).toBeNull();
  });

  it('falls back instead of throwing when the completer throws', async () => {
    const boom: Completer = async () => { throw new Error('network down'); };
    expect(await narrate(freshDb(), arrival, boom, NOW)).toBeNull();
  });
});

describe('settingFor', () => {
  it('describes a known location and is undefined for an unknown one', () => {
    const db = freshDb();
    upsertLocation(db, { id: 'L1', planet: 'kestrel', place: 'plaza', name: 'The Plaza', now: 1 });
    expect(settingFor(db, 'L1')).toEqual({ place: 'The Plaza', planet: 'kestrel', weather: undefined });
    expect(settingFor(db, 'nope')).toBeUndefined();
  });
});
