import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { listAudit } from '../db/repositories/aiAudit.js';
import type { Completer } from '../ai/llmClient.js';
import { getLore, getLoreMeta, setLore } from '../ai/lore.js';
import { setSafetyAlertSink } from '../ai/safety/alerts.js';
import { addServerTerm } from '../ai/safety/blocklist.js';
import type { SafetyClassifier } from '../ai/safety/classifier.js';
import { clearServerLore, LORE_SAVE_COOLDOWN_MS, loreStatus, saveLore, showLoreReply, templateReply, type SaveLoreDeps } from './loreFlow.js';

const NOW = Date.UTC(2026, 11, 13, 10);
const LORE = '## Retaw\nA frozen world. The Ice Wars ended forty years ago; smugglers still run the passes.';

/** UNSAFE when the text says "torture", null (an outage) when it says "static". */
function judge(): SafetyClassifier & { calls: number } {
  const j = {
    name: 'j',
    calls: 0,
    complete: (async (_s: string, user: string) => {
      j.calls++;
      if (/static/.test(user)) return null;
      return /torture/.test(user) ? 'UNSAFE: gore or graphic violence' : 'SAFE';
    }) as Completer,
  };
  return j;
}

function setup(text: string | null = LORE, over: Partial<SaveLoreDeps> = {}) {
  const db = new Database(':memory:');
  applySchema(db);
  const alerts: string[] = [];
  setSafetyAlertSink(async (_db, t) => { alerts.push(t); });
  const j = judge();
  const fetched: string[] = [];
  const deps: SaveLoreDeps = {
    db, gmId: 'gm1', now: NOW,
    file: { name: 'lore.md', size: 2000, contentType: 'text/markdown; charset=utf-8', url: 'https://cdn.example/lore.md' },
    fetchText: async (url) => { fetched.push(url); return text; },
    classifiers: [j],
    ...over,
  };
  return { db, deps, alerts, j, fetched };
}

afterEach(() => setSafetyAlertSink(null));

describe('saveLore', () => {
  it('saves screened lore, records it and tells the mod-feed without quoting it', async () => {
    const { db, deps, alerts, j } = setup();
    expect(await saveLore(deps)).toMatch(new RegExp(`^Saved: ${LORE.length} characters`));
    expect(getLore(db)).toBe(LORE);
    expect(getLoreMeta(db)).toEqual({ by: 'gm1', at: NOW, chars: LORE.length });
    expect(j.calls).toBe(1);
    expect(listAudit(db)[0]).toMatchObject({ kind: 'lore', user_id: 'gm1', outcome: 'saved' });
    expect(alerts).toEqual([`📜 <@gm1> saved new server lore (${LORE.length} characters).`]);
  });

  it('refuses the wrong kind of file, or one too big, before downloading it', async () => {
    const pdf = setup(LORE, { file: { name: 'lore.pdf', size: 2000, contentType: 'application/pdf', url: 'u' } });
    expect(await saveLore(pdf.deps)).toMatch(/\.md.*\.txt/);
    const huge = setup(LORE, { file: { name: 'lore.md', size: 200_000, contentType: 'text/markdown', url: 'u' } });
    expect(await saveLore(huge.deps)).toMatch(/196 KB.*64 KB/);
    expect([...pdf.fetched, ...huge.fetched]).toEqual([]);
  });

  it("refuses when the AI isn't available, without downloading", async () => {
    const { deps, fetched } = setup(LORE, { classifiers: null });
    expect(await saveLore(deps)).toMatch(/isn't available/);
    expect(fetched).toEqual([]);
  });

  it('refuses free-check problems without asking a classifier or starting the cooldown', async () => {
    const { db, deps, j, alerts } = setup('The guild hall is at https://example.org');
    expect(await saveLore(deps)).toBe('Not saved. It contains a link or a web address. The line: "The guild hall is at https://example.org"');
    expect(j.calls).toBe(0);
    expect(alerts).toEqual([]);
    expect(listAudit(db)).toEqual([]);
    expect(await saveLore({ ...deps, fetchText: async () => LORE })).toMatch(/^Saved/);
  });

  it('treats a blocked word as a flag: audited and reported, never asking a classifier', async () => {
    const { db, deps, j, alerts } = setup('The miners call outsiders grubworms.');
    addServerTerm(db, 'grubworm');
    expect(await saveLore(deps)).toMatch(/grubworm/);
    expect(j.calls).toBe(0);
    expect(listAudit(db)[0]).toMatchObject({ kind: 'lore', outcome: 'blocked' });
    expect(alerts).toEqual([expect.stringContaining('contains a blocked word')]);
    expect(alerts[0]).not.toContain('grubworm');
  });

  it('refuses lore the screen flags, naming the section, keeping the old lore', async () => {
    const { db, deps, alerts } = setup(`${LORE}\n\n## The Pits\nThe guards torture prisoners for sport.`);
    setLore(db, 'Old lore.', 'gm0', NOW - 1);
    const reply = await saveLore(deps);
    expect(reply).toMatch(/^Not saved\. Something under "## Retaw", "## The Pits" failed the safety check \(gore or graphic violence\)/);
    expect(getLore(db)).toBe('Old lore.');
    expect(listAudit(db)[0]).toMatchObject({ kind: 'lore', outcome: 'blocked' });
    expect(alerts).toEqual(['🛡️ A lore upload by <@gm1> was refused by the safety check (gore or graphic violence). It was not saved.']);
  });

  it('fails closed on a classifier outage, without calling it a flag', async () => {
    const { db, deps, alerts } = setup(`${LORE}\n\nThe static storms of Relaah.`);
    expect(await saveLore(deps)).toMatch(/couldn't run/);
    expect(getLore(db)).toBeNull();
    expect(alerts).toEqual([]);
  });

  it('allows one screened save per server every 5 minutes', async () => {
    const { deps } = setup();
    expect(await saveLore(deps)).toMatch(/^Saved/);
    expect(await saveLore({ ...deps, now: NOW + 60_000 })).toMatch(/less than 5 minutes ago/);
    expect(await saveLore({ ...deps, now: NOW + LORE_SAVE_COOLDOWN_MS })).toMatch(/^Saved/);
  });

  it('allows 10 screened saves per server per UTC day', async () => {
    const { deps } = setup();
    for (let i = 0; i < 10; i++) expect(await saveLore({ ...deps, now: NOW + i * LORE_SAVE_COOLDOWN_MS })).toMatch(/^Saved/);
    expect(await saveLore({ ...deps, now: NOW + 10 * LORE_SAVE_COOLDOWN_MS })).toMatch(/10 times a day/);
    expect(await saveLore({ ...deps, now: NOW + 24 * 3600_000 })).toMatch(/^Saved/);
  });

  it('cleans the file first: template comments and Windows line endings', async () => {
    const { db, deps } = setup('## Retaw\r\n<!-- note -->\r\nCold.\r\n');
    expect(await saveLore(deps)).toMatch(/^Saved/);
    expect(getLore(db)).toBe('## Retaw\n\nCold.');
  });
});

describe('the other lore commands', () => {
  it('clears lore with a record and a mod-feed line', async () => {
    const { db, alerts } = setup();
    expect(await clearServerLore(db, 'gm1', NOW)).toBe('There is no lore to clear.');
    setLore(db, LORE, 'gm1', NOW);
    expect(await clearServerLore(db, 'gm2', NOW)).toMatch(/cleared/);
    expect(getLore(db)).toBeNull();
    expect(listAudit(db)[0]).toMatchObject({ kind: 'lore', user_id: 'gm2', outcome: 'cleared' });
    expect(alerts).toEqual(['📜 <@gm2> cleared the server lore.']);
  });

  it('shows the lore as a file with who saved it, and says when it is not in use', () => {
    const { db } = setup();
    expect(showLoreReply(db).files).toBeUndefined();
    setLore(db, 'The miners call outsiders grubworms.', 'gm1', NOW);
    const reply = showLoreReply(db);
    expect(reply.content).toMatch(/36 characters, saved by <@gm1>/);
    expect(reply.files).toHaveLength(1);
    expect(reply.allowedMentions).toEqual({ parse: [] });
    addServerTerm(db, 'grubworm');
    expect(loreStatus(db)).toMatch(/Not in use: .*grubworm/);
  });

  it('hands out the starter template as a file', () => {
    expect(templateReply().files).toHaveLength(1);
  });
});
