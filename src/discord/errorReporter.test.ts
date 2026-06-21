import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setErrorChannelId } from '../db/repositories/config.js';
import { formatErrorEmbed, reportError } from './errorReporter.js';

describe('formatErrorEmbed', () => {
  it('includes the context and the error message', () => {
    const embed = formatErrorEmbed('command:/move', new Error('boom'));
    const json = embed.toJSON();
    expect(json.title).toContain('command:/move');
    expect(JSON.stringify(json)).toContain('boom');
  });
});

describe('reportError', () => {
  it('sends an embed to the configured error channel', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    setErrorChannelId(db, 'err1');
    const send = vi.fn(async () => {});
    const client = {
      channels: { fetch: vi.fn(async () => ({ isSendable: () => true, send })) },
    } as never;
    await reportError(client, db, 'ctx', new Error('x'));
    expect(send).toHaveBeenCalled();
  });

  it('does not throw when no error channel is configured', async () => {
    const db = new Database(':memory:');
    applySchema(db);
    const client = { channels: { fetch: vi.fn() } } as never;
    await expect(reportError(client, db, 'ctx', new Error('x'))).resolves.toBeUndefined();
  });
});
