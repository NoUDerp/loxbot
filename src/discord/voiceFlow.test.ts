import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { listAudit } from '../db/repositories/aiAudit.js';
import type { Completer } from '../ai/llmClient.js';
import { setSafetyAlertSink } from '../ai/safety/alerts.js';
import { addServerTerm } from '../ai/safety/blocklist.js';
import type { SafetyClassifier } from '../ai/safety/classifier.js';
import { flagCount } from '../ai/safety/strikes.js';
import { getCreativity, getServerLanguage, getVoice, getVoiceMeta, setVoice, VOICE_SCREENS_PER_DAY } from '../ai/style.js';
import { clearServerVoice, saveVoice, showVoice, styleStatus, updateStyle, voiceStatus } from './voiceFlow.js';

const NOW = Date.UTC(2026, 11, 15, 10);
const VOICE = 'Gruff and terse,\nlike an old dock foreman.';

/** UNSAFE when the text says "mocks", null (an outage) when it says "static". */
function judge(): SafetyClassifier & { calls: number } {
  const j = {
    name: 'j',
    calls: 0,
    complete: (async (_s: string, user: string) => {
      j.calls++;
      if (/static/.test(user)) return null;
      return /mocks/.test(user) ? 'UNSAFE: harassment' : 'SAFE';
    }) as Completer,
  };
  return j;
}

function setup() {
  const db = new Database(':memory:');
  applySchema(db);
  const alerts: string[] = [];
  setSafetyAlertSink(async (_db, t) => { alerts.push(t); });
  const j = judge();
  return { db, alerts, j, save: (text: string, classifiers: SafetyClassifier[] | null = [j]) => saveVoice({ db, gmId: 'gm1', now: NOW, text, classifiers }) };
}

afterEach(() => setSafetyAlertSink(null));

describe('saveVoice', () => {
  it('saves a voice that passes, folded to one paragraph; audits it and tells the mod-feed without quoting it', async () => {
    const { db, alerts, j, save } = setup();
    const reply = await save(VOICE);
    expect(reply).toBe('Saved. The narrator now speaks in this manner:\n> Gruff and terse, like an old dock foreman.');
    expect(j.calls).toBe(1);
    expect(getVoice(db)).toBe('Gruff and terse, like an old dock foreman.');
    expect(getVoiceMeta(db)).toEqual({ by: 'gm1', at: NOW });
    expect(listAudit(db)[0]).toMatchObject({ kind: 'voice', user_id: 'gm1', outcome: 'saved' });
    expect(alerts).toEqual(['🎙️ <@gm1> set a new narrator voice (42 characters).']);
  });

  it('refuses a free-check problem without asking a classifier or telling the mods, but audits it', async () => {
    const { db, alerts, j, save } = setup();
    expect(await save('Like www.example.com')).toBe('Not saved. It contains a link or a web address.');
    expect(j.calls).toBe(0);
    expect(alerts).toEqual([]);
    expect(getVoice(db)).toBeNull();
    expect(listAudit(db)[0]).toMatchObject({ kind: 'voice', outcome: 'blocked', input: 'Like www.example.com' });
  });

  it('refuses a blocked word, auditing it and telling the mods without the word', async () => {
    const { db, alerts, j, save } = setup();
    addServerTerm(db, 'grobnar');
    expect(await save('Calls everyone grobnar.')).toMatch(/^Not saved\. It contains "grobnar"/);
    expect(j.calls).toBe(0);
    expect(alerts).toEqual(['🛡️ A narrator voice set by <@gm1> was refused: it contains a blocked word. It was not saved.']);
    expect(listAudit(db)[0]).toMatchObject({ kind: 'voice', outcome: 'blocked' });
  });

  it('refuses what the classifier flags, telling the GM why and the mods, without counting toward the AI pause', async () => {
    const { db, alerts, save } = setup();
    const reply = await save('Openly mocks the players whenever they fail.');
    expect(reply).toMatch(/^Not saved: it failed the safety check \(harassment\)\. A voice describes how the narrator speaks/);
    // The mod-feed gets neither the voice nor the classifier's words (which can quote it).
    expect(alerts).toEqual(['🛡️ A narrator voice set by <@gm1> was refused by the safety check. It was not saved. (`/ai audit` has the details.)']);
    expect(getVoice(db)).toBeNull();
    expect(flagCount(db, NOW)).toBe(0);
  });

  it('fails closed when the check can\'t run, or the AI is unavailable', async () => {
    const { db, alerts, save } = setup();
    expect(await save('Calm, like static on a quiet channel.')).toBe("Not saved: the safety check couldn't run just now. Try again in a few minutes.");
    expect(await save(VOICE, null)).toMatch(/AI isn't available/);
    expect(alerts).toEqual([]);
    expect(getVoice(db)).toBeNull();
  });

  it(`allows ${VOICE_SCREENS_PER_DAY} checks a day`, async () => {
    const { j, save } = setup();
    for (let i = 0; i < VOICE_SCREENS_PER_DAY; i++) await save(`${VOICE} ${i}`);
    expect(await save(VOICE)).toMatch(/today's checks are used up/);
    expect(j.calls).toBe(VOICE_SCREENS_PER_DAY);
  });
});

describe('clear and show', () => {
  it('clears a saved voice, telling the mod-feed; says so when there is none', async () => {
    const { db, alerts } = setup();
    expect(await clearServerVoice(db, 'gm1', NOW)).toMatch(/^No voice is set/);
    setVoice(db, 'Wry.', 'gm2', NOW);
    expect(await clearServerVoice(db, 'gm1', NOW)).toMatch(/^Voice cleared/);
    expect(getVoice(db)).toBeNull();
    expect(alerts).toEqual(['🎙️ <@gm1> cleared the narrator voice (back to the built-in one).']);
    expect(listAudit(db)[0]).toMatchObject({ kind: 'voice', outcome: 'cleared' });
  });

  it('shows the voice, who set it, and when it is not in use', () => {
    const { db } = setup();
    expect(showVoice(db)).toMatch(/^Voice: built-in/);
    setVoice(db, 'Fond of grobnars.', 'gm2', NOW);
    expect(showVoice(db)).toBe(`Voice: custom (17 characters, set by <@gm2> <t:${NOW / 1000}:R>).\n> Fond of grobnars.`);
    addServerTerm(db, 'grobnars');
    expect(voiceStatus(db)).toContain('⚠️ Not in use: it contains "grobnars"');
  });
});

describe('updateStyle', () => {
  it('changes only what was given, tells the mod-feed once, and shows everything', async () => {
    const { db, alerts } = setup();
    expect(styleStatus(db)).toBe("Creativity: medium. Language: English (a player's own choice in /character wins for their lines).");
    const reply = await updateStyle(db, 'gm1', { creativity: 'high', language: 'spanish' });
    expect(reply.split('\n')[0]).toBe('Updated.');
    expect(reply).toContain("Creativity: high. Language: Spanish (a player's own choice in /character wins for their lines).");
    expect(reply).toContain('Voice: built-in');
    expect(getCreativity(db)).toBe('high');
    expect(getServerLanguage(db)).toBe('Spanish');
    expect(alerts).toEqual(['🎙️ <@gm1> changed the narrator style: creativity high, language Spanish.']);
  });

  it('with nothing new, changes nothing and tells no one', async () => {
    const { db, alerts } = setup();
    expect(await updateStyle(db, 'gm1', {})).not.toContain('Updated.');
    expect(await updateStyle(db, 'gm1', { creativity: 'medium', language: 'English' })).not.toContain('Updated.');
    expect(alerts).toEqual([]);
  });

  it('goes back to English, and refuses a language not on the list without changing anything', async () => {
    const { db, alerts } = setup();
    await updateStyle(db, 'gm1', { language: 'German' });
    expect(await updateStyle(db, 'gm1', { creativity: 'low', language: 'Klingon' })).toMatch(/^"Klingon" isn't a language the narrator can use/);
    expect(getCreativity(db)).toBe('medium');
    expect(getServerLanguage(db)).toBe('German');
    await updateStyle(db, 'gm1', { language: 'english' });
    expect(getServerLanguage(db)).toBeNull();
    expect(alerts).toEqual(['🎙️ <@gm1> changed the narrator style: language German.', '🎙️ <@gm1> changed the narrator style: language English.']);
  });
});
