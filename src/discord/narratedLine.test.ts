import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import { setNarrationEnabled } from '../ai/narration.js';
import { namesInNarration, narrationFor, postNarrated } from './narratedLine.js';
import { narrate } from '../ai/narrator.js';

vi.mock('../ai/llmClient.js', async (original) => ({ ...(await original<typeof import('../ai/llmClient.js')>()), getAiClients: async () => ({}) }));
vi.mock('../ai/narrator.js', async (original) => ({ ...(await original<typeof import('../ai/narrator.js')>()), narrate: vi.fn(async () => 'a line') }));

function freshDb(enabled: boolean) {
  const db = new Database(':memory:');
  applySchema(db);
  setNarrationEnabled(db, enabled);
  return db;
}

const hint = { kind: 'arrival' as const, keep: ['Vael'] };
const later = (ms: number, text: string) => new Promise<string>((r) => setTimeout(() => r(text), ms));

describe('postNarrated', () => {
  it('sends the static line directly, without narration, while narration is off', async () => {
    const sent: string[] = [];
    const resolveText = vi.fn();
    await postNarrated(freshDb(false), 'c1', '*Vael arrives.*', hint, async (t) => { sent.push(t); }, resolveText);
    expect(sent).toEqual(['*Vael arrives.*']);
    expect(resolveText).not.toHaveBeenCalled();
  });

  it('does not make the caller wait for narration', async () => {
    const sent: string[] = [];
    await postNarrated(freshDb(true), 'c2', 'a', hint, async (t) => { sent.push(t); }, () => later(30, 'narrated a'));
    expect(sent).toEqual([]);
    await later(60, '');
    expect(sent).toEqual(['narrated a']);
  });

  it('posts in call order per channel even when an earlier narration is slower', async () => {
    const db = freshDb(true);
    const sent: string[] = [];
    const send = async (t: string) => { sent.push(t); };
    await postNarrated(db, 'c3', 'arrive', hint, send, () => later(40, 'slow arrival'));
    await postNarrated(db, 'c3', 'depart', hint, send, () => later(1, 'fast departure'));
    await postNarrated(db, 'c4', 'other', hint, send, () => later(1, 'other channel'));
    await later(80, '');
    expect(sent.indexOf('slow arrival')).toBeLessThan(sent.indexOf('fast departure'));
    expect(sent.indexOf('other channel')).toBeLessThan(sent.indexOf('slow arrival')); // channels don't block each other
  });
});

describe('narrationFor', () => {
  it('never hands the narrator what changed: it is for the post only (2026-12-21)', async () => {
    expect(await narrationFor(freshDb(true), 'dock', '*Vael arrives.*', { ...hint, summary: '📍 Vael arrives' })).toBe('a line');
    const req = vi.mocked(narrate).mock.calls.at(-1)![1];
    expect(req).toMatchObject({ canonical: '*Vael arrives.*', kind: 'arrival' });
    expect(req).not.toHaveProperty('summary');
    expect(JSON.stringify(req)).not.toContain('📍');
  });
});

describe('namesInNarration (review, 2026-12-30)', () => {
  it("escapes every character's name in a narrator's line, not only the ones it had to keep", () => {
    const db = new Database(':memory:');
    applySchema(db);
    createPlayer(db, { userId: 'u1', characterName: 'Ma_rrow', species: 's', locationId: 'dock', now: 0 });
    expect(namesInNarration(db, '*Vael waves at Ma_rrow.*', ['Vael'])).toBe('*Vael waves at Ma\\_rrow.*');
    expect(namesInNarration(db, '*Vael waves at Ma\\_rrow.*')).toBe('*Vael waves at Ma\\_rrow.*'); // never twice
  });
});
