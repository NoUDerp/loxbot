import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { listAudit, recordAudit } from '../db/repositories/aiAudit.js';
import { createPlayer } from '../db/repositories/players.js';
import ai, { formatAuditRow, voiceOrStyleReply } from './ai.js';

describe('formatAuditRow', () => {
  const db = new Database(':memory:');
  applySchema(db);
  createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 's', locationId: null, now: 0 });
  const T = Date.UTC(2026, 11, 12, 12);

  it('shows posted text, but never model text that was withheld', () => {
    recordAudit(db, { at: T, kind: 'narration', userId: 'u1', input: '*Vael arrives.*', output: 'Vael slips in.', outcome: 'posted' });
    recordAudit(db, {
      at: T + 1, kind: 'narration', userId: 'u1', input: '*Vael arrives.*', output: 'SOMETHING VILE', outcome: 'replaced',
      verdict: { reasons: ['classifier: unsafe'], classifier: [{ model: 'm', verdict: 'unsafe', category: 'hate' }] },
    });
    const [withheld, posted] = listAudit(db).map((r) => formatAuditRow(r, db, 'g1'));
    expect(posted).toContain('out: Vael slips in.');
    expect(withheld).toContain('replaced');
    expect(withheld).toContain('unsafe: hate');
    expect(withheld).toContain('withheld');
    expect(withheld).not.toContain('VILE');
  });

  it('shows where a /do ended and why', () => {
    recordAudit(db, {
      at: T - 1, kind: 'do', userId: 'u1', input: 'stab the mite', outcome: 'blocked',
      verdict: { stage: 'manner-blocked', manner: { text: 'x', reasons: ['classifier: unsafe'], classifier: [{ model: 'm', verdict: 'unsafe', category: 'gore' }] } },
    });
    const line = formatAuditRow(listAudit(db).find((r) => r.kind === 'do')!, db, 'g1');
    expect(line).toContain('do · Vael · **blocked** — manner-blocked; classifier: unsafe; unsafe: gore');
    expect(line).toContain('in: stab the mite');
  });

  it('links a report to the reported message', () => {
    recordAudit(db, { at: T + 2, kind: 'report', userId: 'u1', locationId: 'c1', messageId: 'm1', outcome: 'reported', verdict: { aiWritten: true } });
    expect(formatAuditRow(listAudit(db)[0], db, 'g1')).toContain('https://discord.com/channels/g1/c1/m1');
  });
});

describe('/ai command shape', () => {
  type Opt = { name: string; description: string; type: number; options?: Opt[]; choices?: { name: string; value: string }[]; max_length?: number; autocomplete?: boolean };
  const json = ai.data.toJSON() as unknown as { name: string; description: string; options: Opt[] };

  it('has /ai voice set|show|clear and /ai style with its two options', () => {
    const voice = json.options.find((o) => o.name === 'voice')!;
    expect(voice.options!.map((o) => o.name)).toEqual(['set', 'show', 'clear']);
    expect(voice.options![0].options![0]).toMatchObject({ name: 'text', required: true, max_length: 500 });
    const style = json.options.find((o) => o.name === 'style')!;
    expect(style.options!.map((o) => o.name)).toEqual(['creativity', 'language']);
    expect(style.options![0].choices!.map((c) => c.value)).toEqual(['low', 'medium', 'high']);
    expect(style.options![1]).toMatchObject({ name: 'language', autocomplete: true });
  });

  it("stays within Discord's limits: 100-character descriptions, 8,000 characters in all", () => {
    let total = 0;
    const walk = (o: { name: string; description: string; options?: Opt[]; choices?: { name: string; value: string }[] }) => {
      expect(o.description.length, o.name).toBeLessThanOrEqual(100);
      total += o.name.length + o.description.length;
      for (const c of o.choices ?? []) total += c.name.length + String(c.value).length;
      for (const c of o.options ?? []) walk(c);
    };
    walk(json);
    expect(total).toBeLessThan(8000);
  });
});

describe('/ai voice and /ai style routing', () => {
  const db = () => { const d = new Database(':memory:'); applySchema(d); return d; };
  const safe = async () => [{ name: 'j', complete: (async () => 'SAFE') as never }];

  it('saves, shows and clears a voice; sets and shows the style; leaves other subcommands alone', async () => {
    const d = db();
    let asked = 0;
    const classifiers = async () => { asked++; return safe(); };
    expect(await voiceOrStyleReply(d, 'gm', 1000, 'voice', 'show', {}, classifiers)).toMatch(/^Voice: built-in/);
    expect(await voiceOrStyleReply(d, 'gm', 1000, 'voice', 'set', { text: 'Gruff and terse.' }, classifiers)).toMatch(/^Saved\./);
    expect(asked).toBe(1);
    expect(await voiceOrStyleReply(d, 'gm', 1000, 'voice', 'show', {}, classifiers)).toContain('> Gruff and terse.');
    expect(await voiceOrStyleReply(d, 'gm', 1000, null, 'style', { creativity: 'low', language: 'Japanese' }, classifiers)).toContain('Creativity: low. Language: Japanese');
    expect(await voiceOrStyleReply(d, 'gm', 1000, 'voice', 'clear', {}, classifiers)).toMatch(/^Voice cleared/);
    expect(asked).toBe(1);
    expect(await voiceOrStyleReply(d, 'gm', 1000, null, 'status', {}, classifiers)).toBeNull();
    expect(await voiceOrStyleReply(d, 'gm', 1000, 'lore', 'show', {}, classifiers)).toBeNull();
  });

  it("shows a /do's or a narrated line's language in the audit list", () => {
    const d = db();
    recordAudit(d, { at: 1000, kind: 'do', userId: 'u1', input: 'bebo mi agua', output: 'Kestrel bebe.', verdict: { stage: 'narrated', language: 'Spanish' }, outcome: 'posted' });
    expect(formatAuditRow(listAudit(d)[0], d, 'g')).toContain('narrated; in Spanish');
    recordAudit(d, { at: 2000, kind: 'narration', userId: 'u1', input: '*Vael arrives.*', output: 'Vael llega.', verdict: { reasons: ['missing "Vael"'], language: 'Spanish' }, outcome: 'replaced' });
    expect(formatAuditRow(listAudit(d).find((r) => r.kind === 'narration')!, d, 'g')).toContain('**replaced** — in Spanish; missing "Vael"');
  });

  it('says when a line named the place, and how its retry went (2026-12-17)', () => {
    const d = new Database(':memory:');
    applySchema(d);
    const row = (kind: 'do' | 'narration', verdict: object) => {
      d.exec('DELETE FROM ai_audit');
      recordAudit(d, { at: 1, kind, input: 'x', output: 'y', outcome: 'posted', verdict });
      return formatAuditRow(listAudit(d)[0], d, 'g');
    };
    expect(row('do', { stage: 'narrated', setting: { named: 'landing-port-36', retried: true, stillNamed: false } })).toContain('narrated; named the place ("landing-port-36"), retried');
    expect(row('narration', { setting: { named: 'Retaw', retried: true, stillNamed: true } })).toContain('named the place ("Retaw"), retried, named again');
    expect(row('do', { stage: 'narrated', setting: { named: 'Retaw', retried: true, kept: 'first (no narration)' } })).toContain('retried, kept the first (no narration)');
    expect(row('do', { stage: 'narrated', setting: { named: 'Retaw', retried: false } })).toContain('not retried');
    expect(row('do', { stage: 'narrated' })).not.toContain('named the place');
    // The scene so far (2026-12-19): a line that repeated an earlier one here.
    expect(row('do', { stage: 'narrated', repeat: { phrase: 'the damp salt air', retried: true, replaced: 'x' } })).toContain('narrated; repeated an earlier line ("the damp salt air"), rewritten');
    expect(row('narration', { repeat: { phrase: 'salt air of the bay', retried: false } })).toContain('repeated an earlier line ("salt air of the bay"), not rewritten');
    expect(row('do', { stage: 'narrated', repeat: { phrase: 'p', retried: true, kept: 'first (no narration)' } })).toContain('rewritten, kept the first (no narration)');
    // The re-check (2026-12-19): a /do line that gave someone the event didn't name a pronoun, retried once.
    expect(row('do', { stage: 'narrated', others: { pronoun: 'her', retried: true, replaced: true } })).toContain('narrated; brought in someone the event didn\'t name ("her"), retried');
    expect(row('do', { stage: 'fallback', others: { pronoun: 'she', retried: true, kept: 'no narration' } })).toContain('("she"), retried, still failed (no narration)');
    expect(row('do', { stage: 'fallback', others: { pronoun: 'he', retried: false } })).toContain('("he"), not retried');
    // /rp and /roleplay (2026-12-19): listed as a /do, marked as an /rp; a visible act's line kept back.
    expect(row('do', { stage: 'rp-game-action', mode: 'rp' })).toContain('/rp; rp-game-action');
    expect(row('do', { stage: 'done' })).not.toContain('/rp');
    expect(row('do', { stage: 'done', line: { reasons: ['a name is on the blocklist'] } })).toContain('done; a name is on the blocklist');
  });
});
