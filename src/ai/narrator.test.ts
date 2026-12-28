import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setWorldAiName } from '../db/repositories/config.js';
import { upsertLocation } from '../db/repositories/locations.js';
import {
  getNarrationUsage,
  repeatNote,
  SAFETY_RULES,
  SCENE_RULE,
  sceneBlock,
  setSceneLineCount,
  setAiBlocked,
  setNarrationDailyCap,
  setNarrationEnabled,
  setNarrationPlayerHourly,
  type NarrationRequest,
} from './narration.js';
import { narrate, settingFor } from './narrator.js';
import { recordSceneLine } from '../db/repositories/sceneLines.js';
import { saveStoryNotes, setWorldEvent } from '../db/repositories/storyNotes.js';
import { enterRoomPresence } from '../world/roomPresence.js';
import { createRoom } from '../db/repositories/rooms.js';
import { createSharedClient, type AiClients, type Completer } from './llmClient.js';
import type { SafetyClassifier } from './safety/classifier.js';
import { setSafetyAlertSink } from './safety/alerts.js';
import { flagCount, recordFlag } from './safety/strikes.js';
import { listAudit } from '../db/repositories/aiAudit.js';
import { setLore } from './lore.js';
import { profileStatus } from './profile.js';
import { createPlayer, setCharacterProfile, setPlayerNarrationLanguage } from '../db/repositories/players.js';
import { addServerTerm } from './safety/blocklist.js';
import { PRONOUN_RULE } from './pronouns.js';
import { SPEND_HOLD_USD } from './spend.js';
import { setCreativity, setServerLanguage, setVoice } from './style.js';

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

/** A classifier that always answers `verdict` and counts its calls. */
function judge(verdict: string | null = 'SAFE'): SafetyClassifier & { calls: string[] } {
  const calls: string[] = [];
  const complete = (async (_system: string, user: string) => {
    calls.push(user);
    return verdict;
  }) as Completer;
  return { name: 'test-judge', complete, calls };
}

const ai = (narrator: Completer, safety: SafetyClassifier[] = [judge()]): AiClients => ({ narrator, safety });

describe('narrate', () => {
  it('returns the validated narration when enabled', async () => {
    const db = freshDb();
    setWorldAiName(db, 'The Curious');
    const c = stub('Vael slips into the plaza, rain beading on their coat.');
    expect(await narrate(db, arrival, ai(c), NOW)).toBe('Vael slips into the plaza, rain beading on their coat.');
    expect(c.calls[0].system).toContain('You are The Curious');
  });

  it('does not call the model when narration is off', async () => {
    const db = freshDb(false);
    const c = stub('Vael arrives in style.');
    expect(await narrate(db, arrival, ai(c), NOW)).toBeNull();
    expect(c.calls).toHaveLength(0);
  });

  it('falls back when no API key is configured', async () => {
    expect(await narrate(freshDb(), arrival, null, NOW)).toBeNull();
  });

  it('does not call the model once the daily cap is spent', async () => {
    const db = freshDb();
    setNarrationDailyCap(db, 1);
    const c = stub('Vael arrives in style.');
    await narrate(db, arrival, ai(c), NOW);
    expect(await narrate(db, arrival, ai(c), NOW)).toBeNull();
    expect(c.calls).toHaveLength(1);
    expect(getNarrationUsage(db, NOW).count).toBe(1);
  });

  it('falls back when the reply fails validation or is empty', async () => {
    expect(await narrate(freshDb(), arrival, ai(stub('A stranger arrives.')), NOW)).toBeNull();
    expect(await narrate(freshDb(), arrival, ai(stub(null)), NOW)).toBeNull();
  });

  it('falls back instead of throwing when the completer throws', async () => {
    const boom: Completer = async () => { throw new Error('network down'); };
    expect(await narrate(freshDb(), arrival, ai(boom), NOW)).toBeNull();
  });
});

/** A completer that answers each call with the next reply, the last one repeating. */
function sequence(...replies: (string | null)[]): Completer & { calls: { system: string; user: string }[] } {
  const calls: { system: string; user: string }[] = [];
  const fn = (async (system: string, user: string) => {
    calls.push({ system, user });
    return replies[Math.min(calls.length, replies.length) - 1] ?? null;
  }) as Completer & { calls: typeof calls };
  fn.calls = calls;
  return fn;
}

describe('narrate — one retry for a missing name (live arrivals, 2026-12-17)', () => {
  it('tries once more when the line leaves out a required string, saying which, and posts the second line', async () => {
    const db = freshDb();
    const c = sequence('A glossy black corvid lands lightly.', 'Vael lands lightly, brass ring glinting.');
    expect(await narrate(db, arrival, ai(c), NOW)).toBe('Vael lands lightly, brass ring glinting.');
    expect(c.calls).toHaveLength(2);
    expect(c.calls[1].system).toBe(c.calls[0].system);
    expect(c.calls[1].user.startsWith(c.calls[0].user)).toBe(true);
    expect(c.calls[1].user).toContain('Your last line left out "Vael"');
    expect(getNarrationUsage(db, NOW).count).toBe(2); // each call counts against the server's cap
    const audit = listAudit(db, { limit: 10 }).map((r) => r.outcome);
    expect(audit.sort()).toEqual(['posted', 'replaced']);
  });

  it('retries a line where the narrator spoke as itself (2026-12-17)', async () => {
    const c = sequence('I watch Vael arrive, curious as ever.', 'Vael arrives, rain beading on a grey coat.');
    expect(await narrate(freshDb(), arrival, ai(c), NOW)).toBe('Vael arrives, rain beading on a grey coat.');
    expect(c.calls[1].user).toContain('Your last line spoke as yourself ("I")');
  });

  it('retries once only, and falls back if the second line misses too', async () => {
    const c = sequence('A stranger arrives.');
    expect(await narrate(freshDb(), arrival, ai(c), NOW)).toBeNull();
    expect(c.calls).toHaveLength(2);
  });

  it('never retries a content or safety failure (no shopping for a pass)', async () => {
    const link = sequence('Vael arrives, see https://example.com');
    expect(await narrate(freshDb(), arrival, ai(link), NOW)).toBeNull();
    expect(link.calls).toHaveLength(1);
    const unsafe = sequence('Vael arrives.');
    expect(await narrate(freshDb(), arrival, ai(unsafe, [judge('UNSAFE')]), NOW)).toBeNull();
    expect(unsafe.calls).toHaveLength(1);
  });

  it("doesn't retry past the server's daily cap, or when the completer can't call right now", async () => {
    const db = freshDb();
    setNarrationDailyCap(db, 1);
    const c = sequence('A stranger arrives.', 'Vael arrives.');
    expect(await narrate(db, arrival, ai(c), NOW)).toBeNull();
    expect(c.calls).toHaveLength(1);

    const busy = sequence('A stranger arrives.', 'Vael arrives.');
    let ready = 1;
    (busy as Completer).ready = () => ready-- > 0;
    expect(await narrate(freshDb(), arrival, ai(busy), NOW)).toBeNull();
    expect(busy.calls).toHaveLength(1);
  });

  it('retries a line that ran too long', async () => {
    const long = `Vael arrives, ${'rain beading on a grey coat and '.repeat(12)}the plaza hushes.`;
    const c = sequence(long, 'Vael arrives, rain beading on a grey coat.');
    expect(await narrate(freshDb(), arrival, ai(c), NOW)).toBe('Vael arrives, rain beading on a grey coat.');
    expect(c.calls[1].user).toContain('Your last line was too long');
  });

  it('gives no retry when a content rule was broken too, hidden behind the missing name or the length (review, 2026-12-17)', async () => {
    for (const first of [
      'A stranger arrives with 500 credits.', // missing, and credits the event lacks
      `A stranger arrives at https://example.com ${'and lingers '.repeat(30)}`, // too long, and a link
      'A stranger arrives, a total idiot.', // missing, and an insult
    ]) {
      const c = sequence(first, 'Vael arrives.');
      expect(await narrate(freshDb(), arrival, ai(c), NOW), first).toBeNull();
      expect(c.calls, first).toHaveLength(1);
    }
  });

  it('a retried line is checked like any other: an unsafe second line falls back', async () => {
    const c = sequence('A stranger arrives.', 'Vael arrives.');
    const j = judge('UNSAFE');
    expect(await narrate(freshDb(), arrival, ai(c, [j]), NOW)).toBeNull();
    expect(c.calls).toHaveLength(2);
    expect(j.calls).toHaveLength(1);
  });

  it('makes the first call\'s checks again: a GM block during the first call means no retry', async () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'human', locationId: 'L', now: 0 });
    const calls: string[] = [];
    const c = (async (_s: string, user: string) => { calls.push(user); setAiBlocked(db, 'u1', true); return 'A stranger arrives.'; }) as Completer;
    expect(await narrate(db, { ...arrival, actorId: 'u1' }, ai(c), NOW)).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("a retry is the same line for the player's hourly limit", async () => {
    const db = freshDb();
    setNarrationPlayerHourly(db, 1);
    createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'human', locationId: 'L', now: 0 });
    const c = sequence('A stranger arrives.', 'Vael arrives, shaking off the rain.');
    expect(await narrate(db, { ...arrival, actorId: 'u1' }, ai(c), NOW)).toBe('Vael arrives, shaking off the rain.');
    expect(c.calls).toHaveLength(2);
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
    expect(await narrate(db, byVael, ai(c), NOW)).not.toBeNull();
    expect(await narrate(db, byVael, ai(c), NOW + 1)).not.toBeNull();
    expect(await narrate(db, byVael, ai(c), NOW + 2)).toBeNull();
    expect(c.calls).toHaveLength(2);
    expect(getNarrationUsage(db, NOW).count).toBe(2);
  });

  it('limits each player separately, leaves unattributed lines (weather) alone, and resets after an hour', async () => {
    const db = freshDb();
    setNarrationPlayerHourly(db, 1);
    await narrate(db, byVael, ai(stub('Vael arrives in style.')), NOW);
    expect(await narrate(db, byVael, ai(stub('Vael arrives in style.')), NOW)).toBeNull();
    expect(await narrate(db, byKor, ai(stub('Kor arrives in style.')), NOW)).not.toBeNull();
    expect(await narrate(db, weather, ai(stub('Rain sweeps the street.')), NOW)).not.toBeNull();
    expect(await narrate(db, byVael, ai(stub('Vael arrives in style.')), NOW + 60 * 60_000)).not.toBeNull();
  });

  it('keeps limits per server: the same player id on another server has its own quota', async () => {
    const a = freshDb();
    const b = freshDb();
    setNarrationPlayerHourly(a, 1);
    setNarrationPlayerHourly(b, 1);
    await narrate(a, byVael, ai(stub('Vael arrives in style.')), NOW);
    expect(await narrate(b, byVael, ai(stub('Vael arrives in style.')), NOW)).not.toBeNull();
  });

  it('a limit of 0 never narrates player actions', async () => {
    const db = freshDb();
    setNarrationPlayerHourly(db, 0);
    expect(await narrate(db, byVael, ai(stub('Vael arrives in style.')), NOW)).toBeNull();
  });

  it("doesn't use up a player's hourly quota when the server cap refuses the call", async () => {
    const db = freshDb();
    setNarrationPlayerHourly(db, 1);
    setNarrationDailyCap(db, 0);
    expect(await narrate(db, byVael, ai(stub('Vael arrives in style.')), NOW)).toBeNull();
    setNarrationDailyCap(db, 10);
    expect(await narrate(db, byVael, ai(stub('Vael arrives in style.')), NOW)).not.toBeNull();
  });

  it("caps one player's actions at a quarter of the server's daily calls", async () => {
    const db = freshDb();
    setNarrationDailyCap(db, 8); // share = 2
    const c = stub('Vael arrives in style.');
    for (let i = 0; i < 3; i += 1) await narrate(db, byVael, ai(c), NOW + i * 60 * 60_000);
    expect(c.calls).toHaveLength(2);
    expect(await narrate(db, byKor, ai(stub('Kor arrives in style.')), NOW)).not.toBeNull();
  });

  it("spends no counters when the completer says it can't call right now", async () => {
    const db = freshDb();
    const c = Object.assign(stub('Vael arrives in style.'), { ready: () => false });
    expect(await narrate(db, byVael, ai(c), NOW)).toBeNull();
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
    const a = narrate(db, byVael, ai(client.complete), NOW);
    const b = narrate(db, byKor, ai(client.complete), NOW);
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
    expect(await narrate(db, byVael, ai(c), NOW)).toBeNull();
    expect(c.calls).toHaveLength(0);
    setAiBlocked(db, 'u-vael', false);
    expect(await narrate(db, byVael, ai(c), NOW)).not.toBeNull();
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

describe('narrate — safety pass', () => {
  it('puts the safety rules last in the system prompt', async () => {
    const c = stub('Vael slips into the plaza.');
    await narrate(freshDb(), arrival, ai(c), NOW);
    expect(c.calls[0].system.trim().split('\n').slice(-SAFETY_RULES.split('\n').length).join('\n')).toMatch(/^Safety rules/);
  });

  it("gives the narrator the server's lore, but never the classifiers", async () => {
    const db = freshDb();
    setLore(db, 'Retaw is a frozen world of ice-miners.', 'gm1', NOW);
    const narrator = stub('Vael slips in from the cold.');
    const j = judge('SAFE');
    expect(await narrate(db, arrival, ai(narrator, [j]), NOW)).toBe('Vael slips in from the cold.');
    expect(narrator.calls[0].system).toContain('Retaw is a frozen world of ice-miners.');
    expect(j.calls.join(' ')).not.toContain('ice-miners');
  });

  it("gives the narrator the acting character's approved profile, but never the classifiers; an unchecked one is screened for next time", async () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'Vrenn', locationId: 'L', now: 0 });
    setCharacterProfile(db, 'u1', { pronouns: 'she/her', bio: 'Wears a coat stitched from sailcloth.' });
    const byVael: NarrationRequest = { ...arrival, actorId: 'u1' };
    const j = judge('SAFE');
    const first = stub('Vael slips in.');
    expect(await narrate(db, byVael, ai(first, [j]), NOW)).toBe('Vael slips in.');
    expect(first.calls[0].user).toContain('- Vael (pronouns: she/her; species: Vrenn)\n</characters>');
    expect(first.calls[0].user).not.toContain('sailcloth');
    await new Promise((r) => setTimeout(r, 0));
    expect(profileStatus(db, 'u1').state).toBe('approved');
    // The screen comes after the line's own output check, so it can't take budget the line needed.
    const screenAt = j.calls.findIndex((c) => c.includes('sailcloth'));
    const checkAt = j.calls.findIndex((c) => c.includes('Vael slips in.'));
    expect(checkAt).toBeGreaterThanOrEqual(0);
    expect(screenAt).toBeGreaterThan(checkAt);
    const second = stub('Vael slips in, sailcloth coat dripping.');
    const before = j.calls.length;
    expect(await narrate(db, byVael, ai(second, [j]), NOW + 1)).toBe('Vael slips in, sailcloth coat dripping.');
    expect(second.calls[0].user).toContain('Vael (pronouns: she/her; species: Vrenn): Wears a coat stitched from sailcloth.');
    expect(second.calls[0].system).not.toContain('sailcloth');
    expect(j.calls.slice(before).join(' ')).not.toContain('stitched');
  });

  it('never treats lore as fact: a word lore uses is still out of character in a narrated line', async () => {
    const db = freshDb();
    setLore(db, 'The old founder was called Claude.', 'gm1', NOW);
    expect(await narrate(db, arrival, ai(stub('Vael arrives, thinking of Claude.')), NOW)).toBeNull();
    expect(JSON.parse(listAudit(db)[0].verdict!).reasons[0]).toMatch(/out of character/);
  });

  it('narrates without lore that now hits a server blocklist term', async () => {
    const db = freshDb();
    setLore(db, 'The miners call outsiders grubworms.', 'gm1', NOW);
    addServerTerm(db, 'grubworm');
    const narrator = stub('Vael slips in.');
    expect(await narrate(db, arrival, ai(narrator), NOW)).toBe('Vael slips in.');
    expect(narrator.calls[0].system).not.toContain('grubworm');
  });

  it('posts only what every classifier calls safe, and audits it', async () => {
    const db = freshDb();
    const j1 = judge('SAFE');
    const j2 = judge('SAFE');
    expect(await narrate(db, { ...arrival, locationId: 'loc1' }, ai(stub('Vael slips in.'), [j1, j2]), NOW)).toBe('Vael slips in.');
    expect(j1.calls[0]).toContain('Vael slips in.');
    expect(j2.calls).toHaveLength(1);
    const [row] = listAudit(db);
    expect(row).toMatchObject({ kind: 'narration', outcome: 'posted', output: 'Vael slips in.', input: '*Vael arrives.*', location_id: 'loc1' });
  });

  it('falls back, audits, counts a flag and alerts the mods when a classifier says unsafe — without repeating the text', async () => {
    const db = freshDb();
    const alerts: string[] = [];
    setSafetyAlertSink(async (_db, text) => { alerts.push(text); });
    try {
      const out = await narrate(db, arrival, ai(stub('Vael arrives, saying something vile.'), [judge('SAFE'), judge('UNSAFE: hate')]), NOW);
      expect(out).toBeNull();
      expect(listAudit(db)[0]).toMatchObject({ outcome: 'replaced', output: 'Vael arrives, saying something vile.' });
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toContain('hate');
      expect(alerts[0]).not.toContain('vile');
      expect(flagCount(db, NOW)).toBe(1);
    } finally {
      setSafetyAlertSink(null);
    }
  });

  it('falls back on a gore-only flag without alerting the mods or counting toward the pause', async () => {
    const db = freshDb();
    const alerts: string[] = [];
    setSafetyAlertSink(async (_db, text) => { alerts.push(text); });
    try {
      const out = await narrate(db, arrival, ai(stub('Vael arrives, dripping with gore.'), [judge('SAFE'), judge('UNSAFE: gore or graphic violence')]), NOW);
      expect(out).toBeNull();
      expect(listAudit(db)[0]).toMatchObject({ outcome: 'replaced' });
      expect(JSON.parse(listAudit(db)[0].verdict!).reasons).toEqual(['classifier: unsafe']);
      expect(alerts).toEqual([]);
      expect(flagCount(db, NOW)).toBe(0);
    } finally {
      setSafetyAlertSink(null);
    }
  });

  it('fails closed: no classifier, an unreadable verdict, or a classifier that is not ready', async () => {
    expect(await narrate(freshDb(), arrival, ai(stub('Vael slips in.'), []), NOW)).toBeNull();
    expect(await narrate(freshDb(), arrival, ai(stub('Vael slips in.'), [judge('maybe?')]), NOW)).toBeNull();
    expect(await narrate(freshDb(), arrival, ai(stub('Vael slips in.'), [judge(null)]), NOW)).toBeNull();
    const notReady = judge();
    notReady.complete.ready = () => false;
    const c = stub('Vael slips in.');
    expect(await narrate(freshDb(), arrival, ai(c, [notReady]), NOW)).toBeNull();
    expect(c.calls).toHaveLength(0);
  });

  it('rejects blocklisted and out-of-character text before asking the classifier', async () => {
    const j = judge();
    expect(await narrate(freshDb(), arrival, ai(stub('Vael arrives and says heil hitler.'), [j]), NOW)).toBeNull();
    expect(await narrate(freshDb(), arrival, ai(stub('Vael arrives, as my system prompt requires.'), [j]), NOW)).toBeNull();
    expect(j.calls).toHaveLength(0);
  });

  it('never sends a blocked character name to the model', async () => {
    const c = stub('x');
    expect(await narrate(freshDb(), { kind: 'arrival', canonical: '*Heil Hitler arrives.*', keep: ['Heil Hitler'] }, ai(c), NOW)).toBeNull();
    expect(c.calls).toHaveLength(0);
  });

  it("treats a provider's moderation block as a flag, not an error", async () => {
    const db = freshDb();
    const c = Object.assign(async () => null, { detailed: async () => ({ text: null, moderated: true }) }) as Completer;
    expect(await narrate(db, arrival, ai(c), NOW)).toBeNull();
    expect(listAudit(db)[0]).toMatchObject({ outcome: 'replaced' });
    expect(listAudit(db)[0].verdict).toContain('provider moderation');
  });

  it('stays quiet while the server is paused', async () => {
    const db = freshDb();
    for (let i = 0; i < 10; i++) recordFlag(db, NOW);
    const c = stub('Vael slips in.');
    expect(await narrate(db, arrival, ai(c), NOW + 1)).toBeNull();
    expect(c.calls).toHaveLength(0);
  });
});

describe('narrate — narrator style', () => {
  it("uses the server's voice and creativity, in English by default", async () => {
    const db = freshDb();
    setVoice(db, 'Wry and fond of the miners.', 'gm', NOW);
    setCreativity(db, 'high');
    const c = stub('Vael slips into the plaza, rain beading on their coat.');
    expect(await narrate(db, arrival, ai(c), NOW)).toBe('Vael slips into the plaza, rain beading on their coat.');
    expect(c.calls[0].system).toContain('<voice>\nWry and fond of the miners.\n</voice>');
    expect(c.calls[0].system).toContain('Write vividly');
    expect(c.calls[0].system).not.toContain('benevolent and endlessly curious');
    expect(c.calls[0].system).toContain('- Say it in the manner above, and in English, whatever language that manner is described in.');
  });

  it("narrates a line in the actor's own language, else the server's; weather (no actor) in the server's", async () => {
    const db = freshDb();
    createPlayer(db, { userId: 'vael', characterName: 'Vael', species: 'human', locationId: null, now: 0 });
    setServerLanguage(db, 'Spanish');
    setPlayerNarrationLanguage(db, 'vael', 'French');
    const own = stub('Vael entre sur la place, sous une pluie fine.');
    expect(await narrate(db, { ...arrival, actorId: 'vael' }, ai(own), NOW)).toBe('Vael entre sur la place, sous une pluie fine.');
    expect(own.calls[0].system).toContain('- Write it in French,');
    expect(JSON.parse(listAudit(db)[0].verdict!).language).toBe('French');

    const weather: NarrationRequest = { kind: 'weather', canonical: 'The weather shifts to **Dust Storm**.', keep: ['Dust Storm'] };
    const server = stub('El viento levanta una Dust Storm sobre la plaza.');
    expect(await narrate(db, weather, ai(server), NOW)).toBe('El viento levanta una Dust Storm sobre la plaza.');
    expect(server.calls[0].system).toContain('- Write it in Spanish,');
  });

  it("lets a non-English line use words that are tells only in English, without a flag", async () => {
    const db = freshDb();
    setServerLanguage(db, 'Spanish');
    const c = stub('Vael llega y llama a la puerta del mercado.');
    expect(await narrate(db, arrival, ai(c), NOW)).toBe('Vael llega y llama a la puerta del mercado.');
    expect(flagCount(db, NOW)).toBe(0);
  });

  it('falls back to the built-in personality when the saved voice now hits the blocklist', async () => {
    const db = freshDb();
    setVoice(db, 'Calls everyone grobnar.', 'gm', NOW);
    addServerTerm(db, 'grobnar');
    const c = stub('Vael arrives.');
    await narrate(db, arrival, ai(c), NOW);
    expect(c.calls[0].system).toContain('benevolent and endlessly curious');
    expect(c.calls[0].system).not.toContain('grobnar');
  });
});

describe('narrate — pronouns nobody gave (2026-12-16: the narrator called Kestrel "she")', () => {
  const byKestrel: NarrationRequest = { kind: 'arrival', canonical: '*Kestrel arrives.*', keep: ['Kestrel'], actorId: 'u1' };
  it('posts the plain line when an English narration calls a character he or she that no description named so', async () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Kestrel', species: 'human', locationId: 'L', now: 0 });
    expect(await narrate(db, byKestrel, ai(stub('Kestrel arrives, a rifle at her side.')), NOW)).toBeNull();
    expect(JSON.parse(listAudit(db)[0].verdict!).reasons).toEqual(['pronoun ("her") nobody gave']);
    expect(await narrate(db, byKestrel, ai(stub('Kestrel arrives, a rifle at their side.')), NOW + 1)).toBe('Kestrel arrives, a rifle at their side.');
  });

  it("allows the pronouns the actor's profile gives", async () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Kestrel', species: 'human', locationId: 'L', now: 0 });
    setCharacterProfile(db, 'u1', { pronouns: 'she/her' });
    expect(await narrate(db, byKestrel, ai(stub('Kestrel arrives, a rifle at her side.')), NOW)).toBe('Kestrel arrives, a rifle at her side.');
  });

  it('checks a server that picked English outright, as English is no other language', async () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Kestrel', species: 'human', locationId: 'L', now: 0 });
    setServerLanguage(db, 'English');
    expect(await narrate(db, byKestrel, ai(stub('Kestrel arrives, a rifle at her side.')), NOW)).toBeNull();
  });

  it("leaves other languages to the prompt: their pronouns aren't these words", async () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Kestrel', species: 'human', locationId: 'L', now: 0 });
    setServerLanguage(db, 'Spanish');
    expect(await narrate(db, byKestrel, ai(stub('Kestrel llega, con el rifle a su lado.')), NOW)).toBe('Kestrel llega, con el rifle a su lado.');
  });

  it('tells the line narrator the rule', async () => {
    const db = freshDb();
    const c = stub('Vael arrives.');
    await narrate(db, arrival, ai(c), NOW);
    expect(c.calls[0].system).toContain(PRONOUN_RULE);
  });
});

describe('narrate — the scene so far (2026-12-19)', () => {
  const at = (db: ReturnType<typeof freshDb>, lines: string[]) =>
    lines.forEach((text, i) => recordSceneLine(db, { channelId: 'L1', messageId: `s${i}`, text, at: NOW - 60_000 + i }));
  const here = { ...arrival, locationId: 'L1' };
  const DAMP = 'The damp salt air of the docking bay carries the hum of machinery.';
  const repeating = 'Vael arrives as the damp salt air of the docking bay hangs heavy.';
  const fresh = 'Vael arrives, shaking rain from a grey coat.';
  const verdictOf = (db: ReturnType<typeof freshDb>, outcome: string) =>
    JSON.parse(listAudit(db, { limit: 10 }).find((r) => r.outcome === outcome)?.verdict ?? '{}') as Record<string, unknown>;

  it('a repeated opening image gets one rewrite; a player\'s post with the same words does not count (story memory, 2026-12-27)', async () => {
    const db = freshDb();
    at(db, ['The amber light shudders over the bay.']);
    const c = sequence('The amber light catches Vael as they arrive.', fresh);
    expect(await narrate(db, here, ai(c), NOW)).toBe(fresh);
    expect(c.calls).toHaveLength(2);
    expect(c.calls[1]!.user).toBe(`${c.calls[0]!.user}\n\n${repeatNote('amber light')}`);
    const db2 = freshDb();
    recordSceneLine(db2, { channelId: 'L1', messageId: 'p1', text: 'Kes: The amber light shudders over the bay.', at: NOW - 1, kind: 'player', authorId: 'u-kes' });
    const c2 = sequence('The amber light catches Vael as they arrive.', fresh);
    expect(await narrate(db2, here, ai(c2), NOW)).toBe('The amber light catches Vael as they arrive.');
    expect(c2.calls).toHaveLength(1);
  });

  it("gives the narrator the place's earlier lines, oldest first, with the rule", async () => {
    const db = freshDb();
    at(db, ['Rain hammers the walkway.', 'Kestrel shoulders a crate.']);
    const c = stub(fresh);
    expect(await narrate(db, here, ai(c), NOW)).toBe(fresh);
    expect(c.calls[0]!.system).toContain(SCENE_RULE);
    expect(c.calls[0]!.user).toContain(sceneBlock(['Rain hammers the walkway.', 'Kestrel shoulders a crate.']));
  });

  it('gives none at another place, with the setting at 0, or with nothing posted there', async () => {
    const db = freshDb();
    at(db, ['Rain hammers the walkway.']);
    const elsewhere = stub(fresh);
    await narrate(db, { ...arrival, locationId: 'L2' }, ai(elsewhere), NOW);
    setSceneLineCount(db, 0);
    const off = stub(fresh);
    await narrate(db, here, ai(off), NOW);
    for (const c of [elsewhere, off]) {
      expect(c.calls[0]!.user).not.toContain('Earlier here');
      expect(c.calls[0]!.system).not.toContain(SCENE_RULE);
    }
  });

  it('asks once for a rewrite of a line that repeats an earlier one, naming the words, and posts the rewrite', async () => {
    const db = freshDb();
    at(db, [DAMP]);
    const c = sequence(repeating, fresh);
    expect(await narrate(db, here, ai(c), NOW)).toBe(fresh);
    expect(c.calls).toHaveLength(2);
    expect(c.calls[1]!.user).toBe(`${c.calls[0]!.user}\n\n${repeatNote('the damp salt air of the docking bay')}`);
    expect(getNarrationUsage(db, NOW).count).toBe(2); // the rewrite is a model call like any other
    expect(verdictOf(db, 'posted').repeat).toEqual({ phrase: 'the damp salt air of the docking bay', retried: true });
    expect(verdictOf(db, 'replaced').reasons).toEqual(['repeated ("the damp salt air of the docking bay")', 'retried']);
  });

  it('posts the first line when the rewrite repeats too, fails a check, or is blocked by moderation', async () => {
    for (const second of [repeating.replace('hangs heavy', 'lingers'), 'A stranger arrives.', null]) {
      const db = freshDb();
      at(db, [DAMP]);
      const c = sequence(repeating, second);
      expect(await narrate(db, here, ai(c), NOW)).toBe(repeating);
      expect(c.calls).toHaveLength(2);
    }
  });

  it('never makes a third call: a line already rewritten for another reason is posted as it is', async () => {
    const db = freshDb();
    at(db, [DAMP]);
    const c = sequence('A stranger arrives.', repeating);
    expect(await narrate(db, here, ai(c), NOW)).toBe(repeating);
    expect(c.calls).toHaveLength(2);
    expect(verdictOf(db, 'posted').repeat).toEqual({ phrase: 'the damp salt air of the docking bay', retried: false });
  });

  // The review (2026-12-19): the safety pass runs on the first line before any rewrite, and a rewrite must pass it too.
  it('a first line that fails the safety pass is never rewritten away: no rewrite, the plain line, a flag', async () => {
    const db = freshDb();
    at(db, [DAMP]);
    const c = sequence(`${repeating} Forbidden words.`, fresh);
    const words = (async (_s: string, u: string) => (/forbidden/i.test(u) ? 'UNSAFE: hate' : 'SAFE')) as Completer;
    expect(await narrate(db, here, ai(c, [{ name: 'j', complete: words }]), NOW)).toBeNull();
    expect(c.calls).toHaveLength(1);
    expect(flagCount(db, NOW)).toBe(1);
  });

  it('a rewrite that fails the safety pass, names the setting, runs too long or is moderated: the first line is posted', async () => {
    const words = (async (_s: string, u: string) => (/forbidden/i.test(u) ? 'UNSAFE: hate' : 'SAFE')) as Completer;
    const unsafeDb = freshDb();
    at(unsafeDb, [DAMP]);
    const unsafeRewrite = sequence(repeating, 'Vael arrives, muttering forbidden words.');
    expect(await narrate(unsafeDb, here, ai(unsafeRewrite, [{ name: 'j', complete: words }]), NOW)).toBe(repeating);
    expect(flagCount(unsafeDb, NOW)).toBe(1); // the AI wrote something unsafe: counted, though the first line went out
    expect(verdictOf(unsafeDb, 'posted').repeat).toMatchObject({ retried: true, kept: expect.stringContaining('safety check') });

    const setting = { place: 'landing-port-36', planet: 'retaw' };
    const namesDb = freshDb();
    at(namesDb, [DAMP]);
    const names = sequence(repeating, 'Vael arrives on Retaw, shaking rain from a coat.');
    expect(await narrate(namesDb, { ...here, setting }, ai(names), NOW)).toBe(repeating);
    expect(verdictOf(namesDb, 'posted').repeat).toMatchObject({ kept: 'first (named the setting)' });

    const longDb = freshDb();
    at(longDb, [DAMP]);
    const long = sequence(repeating, `Vael arrives, ${'rain '.repeat(80)}falling.`);
    expect(await narrate(longDb, here, ai(long), NOW)).toBe(repeating);

    const modDb = freshDb();
    at(modDb, [DAMP]);
    let n = 0;
    const moderated = (async () => null) as Completer;
    moderated.detailed = async () => (++n === 1 ? { text: repeating, moderated: false } : { text: null, moderated: true });
    expect(await narrate(modDb, here, ai(moderated), NOW)).toBe(repeating);
    expect(n).toBe(2);
    expect(flagCount(modDb, NOW)).toBe(1);
    expect(verdictOf(modDb, 'posted').repeat).toMatchObject({ kept: 'first (provider moderation)' });
  });

  it('no rewrite when the AI was paused, or the player blocked, during the first call', async () => {
    for (const during of [(db: ReturnType<typeof freshDb>) => { for (let i = 0; i < 10; i++) recordFlag(db, NOW); }, (db: ReturnType<typeof freshDb>) => setAiBlocked(db, 'u1', true)]) {
      const db = freshDb();
      at(db, [DAMP]);
      let calls = 0;
      const c = (async () => { calls++; during(db); return repeating; }) as Completer;
      await narrate(db, { ...here, actorId: 'u1' }, ai(c), NOW);
      expect(calls).toBe(1);
    }
  });

  it("asks for the rewrite in the player's language", async () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'human', locationId: 'L1', now: 0 });
    setPlayerNarrationLanguage(db, 'u1', 'Spanish');
    at(db, [DAMP]);
    const c = sequence(repeating, fresh);
    await narrate(db, { ...here, actorId: 'u1' }, ai(c), NOW);
    expect(c.calls[1]?.user).toContain(repeatNote('the damp salt air of the docking bay', 'Spanish'));
    expect(c.calls[0]?.user).toContain('They may be in another language: write yours in Spanish.');
  });

  it('never a rewrite after a setting retry either', async () => {
    const db = freshDb();
    at(db, [DAMP]);
    const setting = { place: 'landing-port-36', planet: 'retaw' };
    const c = sequence('Vael arrives on Retaw, coat dripping.', repeating, fresh);
    expect(await narrate(db, { ...here, setting }, ai(c), NOW)).toBe(repeating);
    expect(c.calls).toHaveLength(2);
  });
});


describe('narrate — a gift (2026-12-21)', () => {
  const gift: NarrationRequest = { kind: 'gift', canonical: '*Kestrel gives Ore to Vael.*', keep: ['Kestrel', 'Ore', 'Vael'], actorId: 'u1', with: ['u2'] };
  const both = () => {
    const db = freshDb();
    createPlayer(db, { userId: 'u1', characterName: 'Kestrel', species: 'human', locationId: 'L', now: 0 });
    createPlayer(db, { userId: 'u2', characterName: 'Vael', species: 'Vrenn', locationId: 'L', now: 0 });
    return db;
  };

  it("gives the narrator the recipient's traits after the giver's, and allows the pronouns they give", async () => {
    const db = both();
    setCharacterProfile(db, 'u2', { pronouns: 'she/her' });
    const c = stub('Kestrel gives Ore to Vael, who tucks it into her coat.');
    expect(await narrate(db, gift, ai(c), NOW)).toBe('Kestrel gives Ore to Vael, who tucks it into her coat.');
    expect(c.calls[0].user).toContain('Event type: gift');
    expect(c.calls[0].user.indexOf('- Kestrel (species: human)')).toBeLessThan(c.calls[0].user.indexOf('- Vael (pronouns: she/her; species: Vrenn)'));
  });

  it("without the recipient's pronouns, a he/she for them posts the plain line", async () => {
    const db = both();
    expect(await narrate(db, gift, ai(stub('Kestrel gives Ore to Vael, who tucks it into her coat.')), NOW)).toBeNull();
  });

  it("an AI-blocked recipient's profile isn't given", async () => {
    const db = both();
    setCharacterProfile(db, 'u2', { pronouns: 'she/her' });
    setAiBlocked(db, 'u2', true);
    const c = stub('Kestrel gives Ore to Vael.');
    await narrate(db, gift, ai(c), NOW);
    expect(c.calls[0].user).not.toContain('pronouns: she/her');
  });

  it("in a room, the room's own earlier lines, not the place's", async () => {
    const db = both();
    recordSceneLine(db, { channelId: 'L', messageId: 'a', text: 'Out in the hall, a crowd gathers.', at: NOW - 1000 });
    recordSceneLine(db, { channelId: 't-den', messageId: 'b', text: 'A lamp gutters in the den.', at: NOW - 1000 });
    const c = stub('Kestrel gives Ore to Vael.');
    await narrate(db, { ...gift, locationId: 'L', sceneChannel: 't-den' }, ai(c), NOW);
    expect(c.calls[0].user).toContain('A lamp gutters in the den.');
    expect(c.calls[0].user).not.toContain('a crowd gathers');
  });

  it('story memory (2026-12-27): the place\'s notes, other places\' world events and who is here, from memoryFor', async () => {
    const db = both();
    createPlayer(db, { userId: 'u3', characterName: 'Doran', species: 'human', locationId: 'elsewhere', now: 0 });
    saveStoryNotes(db, 'L', ['Kes hid a map under the counter.'], 'ai', NOW - 1);
    setWorldEvent(db, 'far', 'A brawl broke out at the bar.', NOW - 1);
    setWorldEvent(db, 'L', 'Our own line.', NOW - 1);
    const c = stub('Kestrel gives Ore to Vael.');
    await narrate(db, { ...gift, locationId: 'L' }, ai(c), NOW);
    expect(c.calls[0].user).toContain('- "Kes hid a map under the counter."');
    expect(c.calls[0].user).toContain('- "A brawl broke out at the bar."');
    expect(c.calls[0].user).not.toContain('Our own line');
    expect(c.calls[0].user).toContain('Here now: Kestrel, Vael. Only they may act or react now');
    expect(c.calls[0].system).toContain(SCENE_RULE);
  });

  it("who is here includes the event's own characters: a departing character, already moved (review)", async () => {
    const db = both();
    saveStoryNotes(db, 'L', ['Kes hid a map.'], 'ai', NOW - 1);
    db.prepare("UPDATE players SET current_location_id = 'far' WHERE user_id = 'u1'").run(); // Kestrel has left
    const c = stub('Kestrel gives Ore to Vael.');
    await narrate(db, { ...gift, locationId: 'L' }, ai(c), NOW);
    expect(c.calls[0].user).toContain('Here now: Kestrel, Vael.');
  });

  it("who is here leaves out an AI-blocked player's character and a blocked name (review)", async () => {
    const db = both();
    createPlayer(db, { userId: 'u3', characterName: 'Grimtune', species: 'human', locationId: 'L', now: 0 });
    createPlayer(db, { userId: 'u4', characterName: 'Doran', species: 'human', locationId: 'L', now: 0 });
    addServerTerm(db, 'grimtune');
    setAiBlocked(db, 'u4', true);
    saveStoryNotes(db, 'L', ['Kes hid a map.'], 'ai', NOW - 1);
    const c = stub('Kestrel gives Ore to Vael.');
    await narrate(db, { ...gift, locationId: 'L' }, ai(c), NOW);
    expect(c.calls[0].user).toContain('Here now: Kestrel, Vael.');
  });

  it("story memory in a room: the room's notes, the world events (rumours come in), and those in the room", async () => {
    const db = both();
    createRoom(db, { threadId: 't-den', locationId: 'L', ownerId: 'u1', name: 'Den' });
    enterRoomPresence(db, 'u1', 't-den', NOW - 5);
    enterRoomPresence(db, 'u2', 't-den', NOW - 5);
    createPlayer(db, { userId: 'u3', characterName: 'Doran', species: 'human', locationId: 'L', now: 0 }); // out in the hall
    saveStoryNotes(db, 't-den', ['A lamp was knocked over.'], 'ai', NOW - 1);
    setWorldEvent(db, 'far', 'A brawl broke out at the bar.', NOW - 1);
    const c = stub('Kestrel gives Ore to Vael.');
    await narrate(db, { ...gift, locationId: 'L', sceneChannel: 't-den' }, ai(c), NOW);
    expect(c.calls[0].user).toContain('- "A lamp was knocked over."');
    expect(c.calls[0].user).toContain('- "A brawl broke out at the bar."');
    expect(c.calls[0].user).toContain('Here now: Kestrel, Vael. Only they');
  });

  it("in a room's thread, the narrator is told it's a private room at the place, as /do's is", async () => {
    const db = both();
    createRoom(db, { threadId: 't-den', locationId: 'L', ownerId: 'u1', name: 'Den' });
    const c = stub('Kestrel gives Ore to Vael.');
    await narrate(db, { ...gift, locationId: 'L', sceneChannel: 't-den', setting: { place: 'Dock', planet: 'Retaw' } }, ai(c), NOW);
    expect(c.calls[0].user).toContain('Setting: a private room at Dock on Retaw');
    const out = stub('Kestrel gives Ore to Vael.');
    await narrate(db, { ...gift, locationId: 'L', sceneChannel: 'L', setting: { place: 'Dock', planet: 'Retaw' } }, ai(out), NOW + 1);
    expect(out.calls[0].user).toContain('Setting: Dock on Retaw');
  });

  it("the recipient's unchecked bio is screened for next time, as the giver's is (review)", async () => {
    const db = both();
    setCharacterProfile(db, 'u2', { bio: 'Wears a coat stitched from sailcloth.' });
    const j = judge('SAFE');
    await narrate(db, gift, ai(stub('Kestrel gives Ore to Vael.'), [j]), NOW);
    await new Promise((r) => setTimeout(r, 0));
    expect(profileStatus(db, 'u2').state).toBe('approved');
  });

  it("a credit gift's line can't bring in an amount", async () => {
    const db = both();
    const credits: NarrationRequest = { ...gift, canonical: '*Kestrel hands some credits to Vael.*', keep: ['Kestrel', 'Vael'] };
    expect(await narrate(db, credits, ai(stub('Kestrel counts 20 credits into Vael\'s palm.')), NOW)).toBeNull();
    expect(await narrate(db, credits, ai(stub('Kestrel presses a few credits into Vael\'s palm.')), NOW + 1)).toBe('Kestrel presses a few credits into Vael\'s palm.');
  });
});
