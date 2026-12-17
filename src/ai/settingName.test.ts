import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { listAudit } from '../db/repositories/aiAudit.js';
import { getNarrationUsage, setNarrationDailyCap, setNarrationEnabled, settingNamed, settingNameIn, settingNote, type NarrationRequest } from './narration.js';
import { narrate } from './narrator.js';
import type { AiClients, Completer } from './llmClient.js';
import { setSafetyAlertSink } from './safety/alerts.js';
import { addServerTerm } from './safety/blocklist.js';
import { flagCount } from './safety/strikes.js';
import { setServerLanguage } from './style.js';
import type { SafetyClassifier } from './safety/classifier.js';

/**
 * The user, twice (2026-12-17): the narrator names the location in nearly every
 * line ("landing-port-36"). The prompt rule wasn't enough on its own, so a line
 * that names the setting gets one retry.
 */
describe('settingNamed', () => {
  it('finds the setting as its channel name or spaced out, in any case', () => {
    expect(settingNamed('Derpy stands at the edge of landing-port-36, squinting.', 'landing-port-36', [])).toBe('landing-port-36');
    expect(settingNamed('The quiet hum of Landing Port 36 fills the space.', 'landing-port-36', [])).toBe('Landing Port 36');
    expect(settingNamed('Landing-port-36 hums with idling engines.', 'landing-port-36', [])).toBe('Landing-port-36');
    expect(settingNamed('Derpy steps into the main complex on Retaw.', 'main-complex', [])).toBe('main complex');
    expect(settingNamed('The port space elevator groans.', 'port-space_elevator', [])).toBe('port space elevator');
  });

  it('leaves description alone: part of a name, and a one-word name such as a GM\'s "refinery" or "planet"', () => {
    expect(settingNamed('The port hums; the landing pad glows.', 'landing-port-36', [])).toBeNull();
    expect(settingNamed('A landing-port-360 sign flickers.', 'landing-port-36', [])).toBeNull();
    expect(settingNamed('The sport 36 crowd roars.', 'port-36', [])).toBeNull();
    expect(settingNamed("Smoke curls from the refinery's smelters.", 'refinery', [])).toBeNull();
    expect(settingNamed('The planet turns beneath them.', 'planet', [])).toBeNull();
    expect(settingNamed('The elevator hums.', 'elevator', [])).toBeNull();
    // A one-word name with a number in it is a name, not a word.
    expect(settingNamed('Dust drifts across dock7.', 'dock7', [])).toBe('dock7');
  });

  it('a one-word name written as a name, with a capital, is the setting named (live: "beneath the Retaw sun")', () => {
    expect(settingNamed('His squint deepens beneath the Retaw sun.', 'retaw', [])).toBe('Retaw');
    expect(settingNamed("A private ritual beneath Retaw's pale sky.", 'retaw', [])).toBe('Retaw');
    expect(settingNamed('The refinery hums; the Refinery crew waves.', 'refinery', [])).toBe('Refinery');
  });

  it('not at the start of a sentence, where every word has a capital; and outside English, a one-word name not at all (review)', () => {
    expect(settingNamed('Refinery smoke curls overhead.', 'refinery', [])).toBeNull();
    expect(settingNamed('The air is thick. Elevator cables hum.', 'elevator', [])).toBeNull();
    expect(settingNamed('*Refinery smoke curls.*', 'refinery', [])).toBeNull();
    expect(settingNamed('Smoke curls. Beneath the Refinery stacks, Vael waits.', 'refinery', [])).toBe('Refinery');
    // German capitalises every noun.
    expect(settingNamed('Vael blickt über den Planet.', 'planet', [], { capitals: false })).toBeNull();
    expect(settingNamed('Vael kommt in Landing Port 36 an.', 'landing-port-36', [], { capitals: false })).toBe('Landing Port 36');
  });

  it('finds it among Japanese, Chinese or Korean, written without spaces (review)', () => {
    expect(settingNamed('Kestrelはlanding-port-36の端に立つ。', 'landing-port-36', [])).toBe('landing-port-36');
    expect(settingNamed('Kestrel抵达了Landing Port 36。', 'landing-port-36', [])).toBe('Landing Port 36');
    expect(settingNamed('Kestrel이 landing-port-36에 도착한다.', 'landing-port-36', [])).toBe('landing-port-36');
  });

  it('reads a decorated channel name, and other dashes (review)', () => {
    expect(settingNamed('The Abrogate Tavern roars with laughter.', '🍺│abrogate-tavern', [])).toBe('Abrogate Tavern');
    expect(settingNamed('Rain sweeps Landing–Port–36.', 'landing-port-36', [])).toBe('Landing–Port–36');
  });

  it('a name the event needs counts as a whole name, not inside a longer word (review)', () => {
    expect(settingNamed('Beneath the Planet ring, Vael waits.', 'planet', ['Vael reads the planetary survey.'])).toBe('Planet');
  });

  it('settingNameIn: the place, else the planet, whose "planet" word is not its name', () => {
    const at = { place: 'landing-port-36', planet: 'planet-relaah' };
    expect(settingNameIn('Rain sweeps Landing Port 36.', at, [])).toBe('Landing Port 36');
    expect(settingNameIn('Rain sweeps the pad under Relaah\'s twin moons.', at, [])).toBe('Relaah');
    expect(settingNameIn('Rain sweeps planet Relaah.', at, [])).toBe('Relaah');
    expect(settingNameIn('Rain sweeps the pad; the planet turns.', at, [])).toBeNull();
    expect(settingNameIn('Rain sweeps the pad.', {}, [])).toBeNull();
  });

  it('allows a name the event itself needs (a departure to a place of the same name, the player\'s own words)', () => {
    expect(settingNamed('Kestrel leaves for Landing Port 36.', 'landing-port-36', ['Kestrel', 'Landing Port 36'])).toBeNull();
    expect(settingNamed('Kestrel leans on the rail at landing-port-36.', 'landing-port-36', ['Kestrel leans on the rail at landing-port-36.'])).toBeNull();
    expect(settingNamed('Anything.', undefined, [])).toBeNull();
  });

  it('the retry note says which name, and keeps the required strings', () => {
    const req: NarrationRequest = { kind: 'arrival', canonical: '*Vael arrives.*', keep: ['Vael'] };
    expect(settingNote('Landing Port 36', req.keep)).toBe('Your last line named the setting ("Landing Port 36"). Readers already know where they are: write it again without naming the setting, describing the place instead if it helps, and including every required string exactly as written: "Vael".');
    expect(settingNote('Landing Port 36', ['Vael'], 'Japanese')).toMatch(/ Write it in Japanese, keeping the required strings exactly as written\.$/);
  });
});

function sequence(...replies: (string | null)[]): Completer & { calls: string[] } {
  const calls: string[] = [];
  const fn = (async (_system: string, user: string) => {
    calls.push(user);
    return replies[Math.min(calls.length, replies.length) - 1] ?? null;
  }) as Completer & { calls: string[] };
  fn.calls = calls;
  return fn;
}
const safe: SafetyClassifier = { name: 'j', complete: (async () => 'SAFE') as Completer };
const ai = (c: Completer): AiClients => ({ narrator: c, safety: [safe] });
const NOW = Date.UTC(2026, 11, 17, 10);
const arrival: NarrationRequest = { kind: 'arrival', canonical: '*Vael arrives.*', keep: ['Vael'], setting: { place: 'landing-port-36', planet: 'retaw' } };
function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  setNarrationEnabled(db, true);
  return db;
}
const verdicts = (db: Database.Database) => listAudit(db, { limit: 10 }).map((r) => JSON.parse(r.verdict ?? '{}') as Record<string, unknown>);

describe('narrate — a line that names the setting gets one retry (2026-12-17)', () => {
  it('asks again, saying which name, posts the second line, and counts the call', async () => {
    const db = freshDb();
    const c = sequence('Vael steps onto landing-port-36, rain on a grey coat.', 'Vael steps onto the wet deck, rain beading on a grey coat.');
    expect(await narrate(db, arrival, ai(c), NOW)).toBe('Vael steps onto the wet deck, rain beading on a grey coat.');
    expect(c.calls).toHaveLength(2);
    expect(c.calls[1]).toContain('Your last line named the setting ("landing-port-36")');
    expect(getNarrationUsage(db, NOW).count).toBe(2);
    expect(verdicts(db).find((v) => v.setting)).toMatchObject({ setting: { named: 'landing-port-36', retried: true } });
  });

  it('reduces, never bans: a second line that names it too is still posted', async () => {
    const c = sequence('Vael arrives at Landing Port 36.', 'Vael arrives at Landing Port 36 again.');
    expect(await narrate(freshDb(), arrival, ai(c), NOW)).toBe('Vael arrives at Landing Port 36 again.');
  });

  it('a second line that fails keeps the first, which passed', async () => {
    const c = sequence('Vael arrives at Landing Port 36.', 'A stranger arrives.');
    expect(await narrate(freshDb(), arrival, ai(c), NOW)).toBe('Vael arrives at Landing Port 36.');
  });

  it("no retry past the server's daily cap; nor after another retry (one per line)", async () => {
    const db = freshDb();
    setNarrationDailyCap(db, 1);
    const c = sequence('Vael arrives at Landing Port 36.', 'unused');
    expect(await narrate(db, arrival, ai(c), NOW)).toBe('Vael arrives at Landing Port 36.');
    expect(c.calls).toHaveLength(1);
    const twice = sequence('A stranger arrives at Landing Port 36.', 'Vael arrives at Landing Port 36.', 'unused');
    expect(await narrate(freshDb(), arrival, ai(twice), NOW)).toBe('Vael arrives at Landing Port 36.');
    expect(twice.calls).toHaveLength(2);
  });

  it("no retry when the event line itself names it (the player's words, a departure from it)", async () => {
    const c = sequence('Vael leaves Landing Port 36 behind.', 'unused');
    const leaving: NarrationRequest = { ...arrival, kind: 'departure', canonical: '*Vael leaves Landing Port 36.*' };
    expect(await narrate(freshDb(), leaving, ai(c), NOW)).toBe('Vael leaves Landing Port 36 behind.');
    expect(c.calls).toHaveLength(1);
  });

  it('no retry for a line holding a blocked word: it goes to the safety pass and is counted (review)', async () => {
    const db = freshDb();
    addServerTerm(db, 'grobnar');
    const alerts: string[] = [];
    setSafetyAlertSink(async (_db, t) => { alerts.push(t); });
    try {
      const c = sequence('Vael arrives at Landing Port 36, cursing grobnar.', 'Vael arrives, rain on a grey coat.');
      expect(await narrate(db, arrival, ai(c), NOW)).toBeNull();
      expect(c.calls).toHaveLength(1);
    } finally {
      setSafetyAlertSink(null);
    }
  });

  it('a retry the provider blocks is flagged as what it was, and the first line goes on (review)', async () => {
    const db = freshDb();
    const alerts: string[] = [];
    setSafetyAlertSink(async (_db, t) => { alerts.push(t); });
    try {
      let n = 0;
      const c = (async () => null) as Completer;
      c.detailed = async () => (++n === 1 ? { text: 'Vael arrives at Landing Port 36.', moderated: false } : { text: null, moderated: true });
      expect(await narrate(db, arrival, ai(c), NOW)).toBe('Vael arrives at Landing Port 36.');
      expect(flagCount(db, NOW)).toBe(1);
      expect(alerts.join('\n')).toContain('its retry was blocked by the model provider\'s moderation');
      expect(alerts.join('\n')).not.toContain("The game's own line was posted instead");
    } finally {
      setSafetyAlertSink(null);
    }
  });

  it("in another language a one-word place isn't looked for: German capitalises every noun (review)", async () => {
    const db = freshDb();
    setServerLanguage(db, 'German');
    const c = sequence('Vael kommt auf dem Planet an.', 'unused');
    await narrate(db, { ...arrival, setting: { place: 'planet', planet: 'retaw' } }, ai(c), NOW);
    expect(c.calls).toHaveLength(1);
  });

  it('a line that leaves the setting unnamed is posted at once', async () => {
    const c = sequence('Vael arrives, shaking rain from a grey coat.');
    expect(await narrate(freshDb(), arrival, ai(c), NOW)).toBe('Vael arrives, shaking rain from a grey coat.');
    expect(c.calls).toHaveLength(1);
  });
});
