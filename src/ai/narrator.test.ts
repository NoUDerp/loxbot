import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setWorldAiName } from '../db/repositories/config.js';
import { upsertLocation } from '../db/repositories/locations.js';
import {
  getNarrationUsage,
  setAiBlocked,
  setNarrationDailyCap,
  setNarrationEnabled,
  setNarrationPlayerHourly,
  type NarrationRequest,
} from './narration.js';
import { narrate, settingFor } from './narrator.js';
import { createSharedClient, type Completer } from './llmClient.js';
import { SPEND_HOLD_USD } from './spend.js';

afterEach(() => vi.restoreAllMocks());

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

describe('narrate — per-player limits', () => {
  const byVael: NarrationRequest = { ...arrival, actorId: 'u-vael' };
  const byKor: NarrationRequest = { kind: 'arrival', canonical: '*Kor arrives.*', keep: ['Kor'], actorId: 'u-kor' };
  const weather: NarrationRequest = { kind: 'weather', canonical: 'The weather shifts to **Rain**.', keep: ['Rain'] };

  it("stops narrating a player's actions past their hourly limit, without spending the server cap", async () => {
    const db = freshDb();
    setNarrationPlayerHourly(db, 2);
    const c = stub('Vael arrives in style.');
    expect(await narrate(db, byVael, c, NOW)).not.toBeNull();
    expect(await narrate(db, byVael, c, NOW + 1)).not.toBeNull();
    expect(await narrate(db, byVael, c, NOW + 2)).toBeNull();
    expect(c.calls).toHaveLength(2);
    expect(getNarrationUsage(db, NOW).count).toBe(2);
  });

  it('limits each player separately, leaves unattributed lines (weather) alone, and resets after an hour', async () => {
    const db = freshDb();
    setNarrationPlayerHourly(db, 1);
    await narrate(db, byVael, stub('Vael arrives in style.'), NOW);
    expect(await narrate(db, byVael, stub('Vael arrives in style.'), NOW)).toBeNull();
    expect(await narrate(db, byKor, stub('Kor arrives in style.'), NOW)).not.toBeNull();
    expect(await narrate(db, weather, stub('Rain sweeps the street.'), NOW)).not.toBeNull();
    expect(await narrate(db, byVael, stub('Vael arrives in style.'), NOW + 60 * 60_000)).not.toBeNull();
  });

  it('keeps limits per server: the same player id on another server has its own quota', async () => {
    const a = freshDb();
    const b = freshDb();
    setNarrationPlayerHourly(a, 1);
    setNarrationPlayerHourly(b, 1);
    await narrate(a, byVael, stub('Vael arrives in style.'), NOW);
    expect(await narrate(b, byVael, stub('Vael arrives in style.'), NOW)).not.toBeNull();
  });

  it('a limit of 0 never narrates player actions', async () => {
    const db = freshDb();
    setNarrationPlayerHourly(db, 0);
    expect(await narrate(db, byVael, stub('Vael arrives in style.'), NOW)).toBeNull();
  });

  it("doesn't use up a player's hourly quota when the server cap refuses the call", async () => {
    const db = freshDb();
    setNarrationPlayerHourly(db, 1);
    setNarrationDailyCap(db, 0);
    expect(await narrate(db, byVael, stub('Vael arrives in style.'), NOW)).toBeNull();
    setNarrationDailyCap(db, 10);
    expect(await narrate(db, byVael, stub('Vael arrives in style.'), NOW)).not.toBeNull();
  });

  it("caps one player's actions at a quarter of the server's daily calls", async () => {
    const db = freshDb();
    setNarrationDailyCap(db, 8); // share = 2
    const c = stub('Vael arrives in style.');
    for (let i = 0; i < 3; i += 1) await narrate(db, byVael, c, NOW + i * 60 * 60_000);
    expect(c.calls).toHaveLength(2);
    expect(await narrate(db, byKor, stub('Kor arrives in style.'), NOW)).not.toBeNull();
  });

  it("spends no counters when the completer says it can't call right now", async () => {
    const db = freshDb();
    const c = Object.assign(stub('Vael arrives in style.'), { ready: () => false });
    expect(await narrate(db, byVael, c, NOW)).toBeNull();
    expect(c.calls).toHaveLength(0);
    expect(getNarrationUsage(db, NOW).count).toBe(0);
  });

  it('two lines racing for the last of the budget spend the server cap once, for the one real call', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const db = freshDb();
    const meta = freshDb();
    let release!: () => void;
    const fetchImpl = vi.fn(() => new Promise<Response>((r) => {
      release = () => r(new Response(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: 'Vael arrives in style.' } }],
        usage: { cost: 0.00006 },
      }), { status: 200 }));
    }));
    const { client } = createSharedClient(
      { apiKey: 'k', model: 'm', budgetUsd: SPEND_HOLD_USD * 1.5 }, meta, fetchImpl as unknown as typeof fetch,
    );
    const a = narrate(db, byVael, client.complete, NOW);
    const b = narrate(db, byKor, client.complete, NOW);
    expect(await b).toBeNull();
    release();
    expect(await a).not.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(getNarrationUsage(db, NOW).count).toBe(1);
  });

  it("never sends a blocked player's actions to the model", async () => {
    const db = freshDb();
    setAiBlocked(db, 'u-vael', true);
    const c = stub('Vael arrives in style.');
    expect(await narrate(db, byVael, c, NOW)).toBeNull();
    expect(c.calls).toHaveLength(0);
    setAiBlocked(db, 'u-vael', false);
    expect(await narrate(db, byVael, c, NOW)).not.toBeNull();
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
