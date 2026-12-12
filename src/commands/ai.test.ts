import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { listAudit, recordAudit } from '../db/repositories/aiAudit.js';
import { createPlayer } from '../db/repositories/players.js';
import { formatAuditRow } from './ai.js';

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
