import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { OPENROUTER_URL, costOf, createCompleter, requestCompletion, type LlmOptions } from './llmClient.js';
import { SPEND_HOLD_USD, createSpendLedger } from './spend.js';

afterEach(() => vi.restoreAllMocks());

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const ok = (content: unknown, finish = 'stop') => reply(200, {
  choices: [{ finish_reason: finish, message: { role: 'assistant', content } }],
  usage: { prompt_tokens: 120, completion_tokens: 20, cost: 0.00002, completion_tokens_details: { reasoning_tokens: 4 } },
});

function opts(fetchImpl: typeof fetch, extra: Partial<LlmOptions> = {}): LlmOptions {
  return { apiKey: 'sk-test', model: 'anthropic/claude-haiku-5.5', fetch: fetchImpl, ...extra };
}

describe('requestCompletion', () => {
  it('posts an OpenRouter chat completion with the system and user prompts', async () => {
    const fetchImpl = vi.fn(async () => ok('Vael slips in.'));
    await requestCompletion(opts(fetchImpl, { reasoningEffort: 'low' }), 'SYS', 'USER');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(OPENROUTER_URL);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
    expect(JSON.parse(init.body as string)).toEqual({
      model: 'anthropic/claude-haiku-5.5',
      messages: [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'USER' }],
      max_tokens: 1024,
      reasoning: { effort: 'low', exclude: true },
    });
  });

  it('leaves reasoning to the model default when no effort is configured', async () => {
    const fetchImpl = vi.fn(async () => ok('x'));
    await requestCompletion(opts(fetchImpl), 'S', 'U');
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(init.body as string)).not.toHaveProperty('reasoning');
  });

  it('returns the text and usage of a finished reply', async () => {
    const res = await requestCompletion(opts(async () => ok('  Vael slips in.  ')), 'S', 'U');
    expect(res.text).toBe('Vael slips in.');
    expect(res.finishReason).toBe('stop');
    expect(res.usage).toEqual({ promptTokens: 120, completionTokens: 20, reasoningTokens: 4, cost: 0.00002 });
    expect(res.error).toBeUndefined();
  });

  it('joins array content parts', async () => {
    const res = await requestCompletion(opts(async () => ok([{ type: 'text', text: 'Vael ' }, { type: 'text', text: 'slips in.' }])), 'S', 'U');
    expect(res.text).toBe('Vael slips in.');
  });

  it('discards truncated or filtered replies without calling them errors', async () => {
    for (const finish of ['length', 'content_filter']) {
      const res = await requestCompletion(opts(async () => ok('Vael sl', finish)), 'S', 'U');
      expect(res.text).toBeNull();
      expect(res.error).toBeUndefined();
    }
  });

  it('reports HTTP errors with their status and message', async () => {
    const res = await requestCompletion(opts(async () => reply(400, { error: { code: 400, message: 'bad model' } })), 'S', 'U');
    expect(res.error).toEqual({ status: 400, message: 'bad model' });
  });

  it('treats an error in a 200 body, or a mid-reply failure, as an error', async () => {
    const bodyError = await requestCompletion(opts(async () => reply(200, { error: { code: 502, message: 'provider down' } })), 'S', 'U');
    expect(bodyError.error).toEqual({ status: 502, message: 'provider down' });
    const midReply = await requestCompletion(opts(async () => ok('Vael', 'error')), 'S', 'U');
    expect(midReply.text).toBeNull();
    expect(midReply.error?.status).toBe(200);
  });

  it('reports network failures and timeouts with a null status', async () => {
    const res = await requestCompletion(opts(async () => { throw new TypeError('fetch failed'); }), 'S', 'U');
    expect(res.error?.status).toBeNull();
    const slow: typeof fetch = (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    });
    const timedOut = await requestCompletion(opts(slow, { timeoutMs: 10 }), 'S', 'U');
    expect(timedOut.error).toEqual({ status: null, message: 'timed out' });
  });

  it('reports a timeout that fires after the headers arrive, while the body is still generating', async () => {
    const headersThenStall: typeof fetch = async (_url, init) => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: () => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      }),
    }) as Response;
    const res = await requestCompletion(opts(headersThenStall, { timeoutMs: 10 }), 'S', 'U');
    expect(res.error).toEqual({ status: null, message: 'timed out' });
  });

  it('treats a 200 with no choices, or an unreadable body, as an error', async () => {
    const empty = await requestCompletion(opts(async () => reply(200, {})), 'S', 'U');
    expect(empty.error).toEqual({ status: 200, message: 'reply had no choices' });
    const garbled = await requestCompletion(opts(async () => new Response('<html>', { status: 200 })), 'S', 'U');
    expect(garbled.error?.status).toBeNull();
  });
});

describe('createCompleter', () => {
  const quiet = () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  };

  it('returns the reply text', async () => {
    const { complete } = createCompleter(opts(async () => ok('Vael slips in.')));
    expect(await complete('S', 'U')).toBe('Vael slips in.');
  });

  it('disables itself until restart when the key is rejected (401)', async () => {
    quiet();
    const fetchImpl = vi.fn(async () => reply(401, { error: { code: 401, message: 'No auth credentials found' } }));
    const client = createCompleter(opts(fetchImpl));
    expect(await client.complete('S', 'U')).toBeNull();
    expect(client.status()).toBe('disabled');
    expect(await client.complete('S', 'U')).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('never disables on a moderation block (403), but repeated blocks pause it', async () => {
    quiet();
    const fetchImpl = vi.fn(async () => reply(403, { error: { code: 403, message: 'flagged' } }));
    const client = createCompleter(opts(fetchImpl));
    expect(await client.complete('S', 'U')).toBeNull();
    expect(client.status()).toBe('ready');
    await client.complete('S', 'U');
    await client.complete('S', 'U');
    expect(client.status()).toBe('paused');
  });

  it('pauses for 5 minutes after three failures in a row, then retries', async () => {
    quiet();
    let t = 1_000_000;
    const fetchImpl = vi.fn(async () => reply(402, { error: { code: 402, message: 'Insufficient credits' } }));
    const client = createCompleter(opts(fetchImpl), { now: () => t });
    for (let i = 0; i < 3; i += 1) await client.complete('S', 'U');
    expect(client.status()).toBe('paused');
    expect(await client.complete('S', 'U')).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    t += 5 * 60_000;
    expect(client.status()).toBe('ready');
    fetchImpl.mockImplementation(async () => ok('Vael slips in.'));
    expect(await client.complete('S', 'U')).toBe('Vael slips in.');
  });

  it('a success resets the failure count', async () => {
    quiet();
    const fail = () => reply(503, { error: { code: 503, message: 'no provider' } });
    const replies = [fail(), fail(), ok('fine'), fail(), fail()];
    const client = createCompleter(opts(async () => replies.shift()!));
    for (let i = 0; i < 5; i += 1) await client.complete('S', 'U');
    expect(client.status()).toBe('ready');
  });
});

describe('costOf', () => {
  it('uses the reported cost, 0 for a 4xx rejection, and unknown for anything else', () => {
    expect(costOf({ text: 'x', finishReason: 'stop', usage: { cost: 0.00006 }, ms: 1 })).toBe(0.00006);
    for (const status of [400, 401, 402, 403]) {
      expect(costOf({ text: null, finishReason: null, error: { status, message: '' }, ms: 1 })).toBe(0);
    }
    for (const status of [null, 200, 502]) {
      expect(costOf({ text: null, finishReason: null, error: { status, message: '' }, ms: 1 })).toBeUndefined();
    }
    expect(costOf({ text: 'x', finishReason: 'stop', ms: 1 })).toBeUndefined(); // no usage reported
  });
});

describe('createCompleter with a spend budget', () => {
  const NOON = Date.parse('2026-12-12T12:00:00Z');
  function ledger(budgetUsd: number) {
    const db = new Database(':memory:');
    applySchema(db);
    return createSpendLedger(db, budgetUsd);
  }

  it('charges each call its reported cost', async () => {
    const budget = ledger(1);
    const { complete } = createCompleter(opts(async () => ok('Vael slips in.')), { now: () => NOON, budget });
    await complete('S', 'U');
    await complete('S', 'U');
    expect(budget.today(NOON)).toMatchObject({ usd: 0.00004, calls: 2 });
  });

  it('charges a reply the caller may still discard (truncated), and estimates an unreported cost', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const budget = ledger(1);
    const replies = [ok('Vael sl', 'length'), new Response('<html>', { status: 200 })];
    const { complete } = createCompleter(opts(async () => replies.shift()!), { now: () => NOON, budget });
    await complete('S', 'U');
    await complete('S', 'U');
    expect(budget.today(NOON).usd).toBeCloseTo(0.00002 + SPEND_HOLD_USD);
  });

  it('skips the call entirely when the budget is spent, and reports over-budget', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => ok('x'));
    const client = createCompleter(opts(fetchImpl), { now: () => NOON, budget: ledger(0) });
    expect(await client.complete('S', 'U')).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(client.status()).toBe('over-budget');
  });
});
