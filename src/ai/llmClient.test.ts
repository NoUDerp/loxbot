import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { OPENROUTER_URL, costOf, createCompleter, createSharedClient, requestCompletion, type LlmOptions } from './llmClient.js';
import type { SpendBudget } from './spend.js';
import { SPEND_HOLD_USD, createSpendLedger } from './spend.js';

afterEach(() => vi.restoreAllMocks());

// For tests about the breaker and replies, not spending: never refuses, records nothing.
const unlimited: SpendBudget = {
  tryReserve: () => ({ day: '', usd: 0 }),
  settle: () => {},
  isExhausted: () => false,
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const ok = (content: unknown, finish = 'stop') => reply(200, {
  choices: [{ finish_reason: finish, message: { role: 'assistant', content } }],
  usage: { prompt_tokens: 120, completion_tokens: 20, cost: 0.00002, completion_tokens_details: { reasoning_tokens: 4 }, prompt_tokens_details: { cached_tokens: 100 } },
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
      provider: { data_collection: 'deny' },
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
    expect(res.usage).toEqual({ promptTokens: 120, completionTokens: 20, reasoningTokens: 4, cachedTokens: 100, cost: 0.00002 });
    expect(res.error).toBeUndefined();
  });

  it('joins array content parts', async () => {
    const res = await requestCompletion(opts(async () => ok([{ type: 'text', text: 'Vael ' }, { type: 'text', text: 'slips in.' }])), 'S', 'U');
    expect(res.text).toBe('Vael slips in.');
  });

  it('discards truncated or filtered replies without calling them errors; a filter is moderation', async () => {
    for (const finish of ['length', 'content_filter']) {
      const res = await requestCompletion(opts(async () => ok('Vael sl', finish)), 'S', 'U');
      expect(res.text).toBeNull();
      expect(res.error).toBeUndefined();
      expect(res.moderated).toBe(finish === 'content_filter' ? true : undefined);
    }
  });

  it('reports HTTP errors with their status and message', async () => {
    const res = await requestCompletion(opts(async () => reply(400, { error: { code: 400, message: 'bad model' } })), 'S', 'U');
    expect(res.error).toEqual({ status: 400, message: 'bad model', beforeGeneration: true });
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

describe('requestCompletion with tools', () => {
  const tools = [{ name: 'move', description: 'Go somewhere', parameters: { type: 'object', properties: { destination: { type: 'string' } } } }];
  const called = (toolCalls: unknown, finish = 'tool_calls') => reply(200, {
    choices: [{ finish_reason: finish, message: { role: 'assistant', content: null, tool_calls: toolCalls } }],
  });

  it('offers the tools (and tool_choice only when set); plain requests stay unchanged', async () => {
    const fetchImpl = vi.fn(async () => ok('x'));
    await requestCompletion(opts(fetchImpl, { tools, toolChoice: 'auto' }), 'S', 'U');
    await requestCompletion(opts(fetchImpl, { tools }), 'S', 'U');
    await requestCompletion(opts(fetchImpl), 'S', 'U');
    const bodies = fetchImpl.mock.calls.map((c) => JSON.parse((c as unknown as [string, RequestInit])[1].body as string));
    expect(bodies[0].tools).toEqual([{ type: 'function', function: tools[0] }]);
    expect(bodies[0].tool_choice).toBe('auto');
    expect(bodies[1]).not.toHaveProperty('tool_choice');
    expect(bodies[2]).not.toHaveProperty('tools');
  });

  it('parses the calls, with string or object arguments', async () => {
    const res = await requestCompletion(opts(async () => called([
      { id: 'c1', type: 'function', function: { name: 'move', arguments: '{"destination":"Refinery"}' } },
      { id: 'c2', type: 'function', function: { name: 'hunt', arguments: '' } },
      { id: 'c3', type: 'function', function: { name: 'move', arguments: { destination: 'Living Quarters' } } },
    ]), { tools }), 'S', 'U');
    expect(res.error).toBeUndefined();
    expect(res.text).toBeNull();
    expect(res.toolCalls).toEqual([
      { name: 'move', args: { destination: 'Refinery' }, raw: '{"destination":"Refinery"}' },
      { name: 'hunt', args: {}, raw: '' },
      { name: 'move', args: { destination: 'Living Quarters' }, raw: '{"destination":"Living Quarters"}' },
    ]);
  });

  it('keeps malformed or non-object arguments as raw with null args, and skips nameless calls', async () => {
    const res = await requestCompletion(opts(async () => called([
      { function: { name: 'move', arguments: '{"destination": "Refin' } },
      { function: { name: 'move', arguments: '["Refinery"]' } },
      { function: { arguments: '{}' } },
      'junk',
    ], 'length'), { tools }), 'S', 'U');
    expect(res.toolCalls).toEqual([
      { name: 'move', args: null, raw: '{"destination": "Refin' },
      { name: 'move', args: null, raw: '["Refinery"]' },
    ]);
  });

  it('returns no toolCalls when the model replies in text, or when no tools were offered', async () => {
    const text = await requestCompletion(opts(async () => ok('Where to?'), { tools }), 'S', 'U');
    expect(text.text).toBe('Where to?');
    expect(text).not.toHaveProperty('toolCalls');
    const unoffered = await requestCompletion(opts(async () => called([{ function: { name: 'move', arguments: '{}' } }])), 'S', 'U');
    expect(unoffered).not.toHaveProperty('toolCalls');
  });
});

describe('createCompleter', () => {
  const quiet = () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  };

  it('returns the reply text', async () => {
    const { complete } = createCompleter(opts(async () => ok('Vael slips in.')), { budget: unlimited });
    expect(await complete('S', 'U')).toBe('Vael slips in.');
  });

  it('disables itself until restart when the key is rejected (401)', async () => {
    quiet();
    const fetchImpl = vi.fn(async () => reply(401, { error: { code: 401, message: 'No auth credentials found' } }));
    const client = createCompleter(opts(fetchImpl), { budget: unlimited });
    expect(await client.complete('S', 'U')).toBeNull();
    expect(client.status()).toBe('disabled');
    expect(await client.complete('S', 'U')).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('treats a moderation block as about the content: never disables or pauses, and says so', async () => {
    quiet();
    const flagged = { error: { code: 403, message: 'flagged', metadata: { reasons: ['hate'], flagged_input: 'x', provider_name: 'P', model_slug: 'm' } } };
    const fetchImpl = vi.fn(async () => reply(403, flagged));
    const client = createCompleter(opts(fetchImpl), { budget: unlimited });
    for (let i = 0; i < 5; i++) expect(await client.complete.detailed!('S', 'U')).toEqual({ text: null, moderated: true });
    expect(client.status()).toBe('ready');

    const filtered = createCompleter(opts(async () => ok('x', 'content_filter')), { budget: unlimited });
    for (let i = 0; i < 4; i++) expect(await filtered.complete.detailed!('S', 'U')).toEqual({ text: null, moderated: true });
    expect(filtered.status()).toBe('ready');
  });

  it('counts a 403 without moderation metadata (a guardrail or permission refusal) as a failure', async () => {
    quiet();
    const fetchImpl = vi.fn(async () => reply(403, { error: { code: 403, message: 'guardrail' } }));
    const client = createCompleter(opts(fetchImpl), { budget: unlimited });
    expect(await client.complete.detailed!('S', 'U')).toEqual({ text: null, moderated: false });
    expect(client.status()).toBe('ready');
    await client.complete('S', 'U');
    await client.complete('S', 'U');
    expect(client.status()).toBe('paused');
  });

  it("treats a provider's own content block (Gemini's 403, do-gate 2026-12-17) as moderation, as an HTTP 403 or in a 200 body", async () => {
    quiet();
    const gemini = { error: { code: 403, message: 'Gemini blocked the request: PROHIBITED_CONTENT' } };
    for (const status of [403, 200]) {
      const fetchImpl = vi.fn(async () => reply(status, gemini));
      const client = createCompleter(opts(fetchImpl), { budget: unlimited });
      for (let i = 0; i < 4; i++) expect(await client.complete.detailed!('S', 'U')).toEqual({ text: null, moderated: true });
      expect(client.status()).toBe('ready');
      expect(fetchImpl).toHaveBeenCalledTimes(4);
    }
    const http = await requestCompletion(opts(async () => reply(403, gemini)), 'S', 'U');
    expect(http).toMatchObject({ moderated: true, error: { status: 403, message: gemini.error.message, beforeGeneration: true } });
    expect(costOf(http)).toBe(0);
    for (const reason of ['SAFETY', 'BLOCKLIST', 'SPII']) {
      const res = await requestCompletion(opts(async () => reply(403, { error: { code: 403, message: `Gemini blocked the request: ${reason}` } })), 'S', 'U');
      expect(res.moderated, reason).toBe(true);
    }
  });

  it('still counts any other 403 as a failure, and the same words under another status are not moderation', async () => {
    quiet();
    for (const message of [
      'Gemini blocked the request: OTHER',
      'Gemini blocked the request: PROHIBITED_CONTENTS',
      'This key is blocked in your region',
      'safety settings are not supported for this model',
      'Your organization blocked the request: safety settings are locked', // the reasons are Gemini's, in capitals
    ]) {
      const client = createCompleter(opts(async () => reply(403, { error: { code: 403, message } })), { budget: unlimited });
      for (let i = 0; i < 3; i++) expect(await client.complete.detailed!('S', 'U'), message).toEqual({ text: null, moderated: false });
      expect(client.status(), message).toBe('paused');
    }
    for (const status of [400, 429, 502]) {
      const block = { error: { code: status, message: 'Gemini blocked the request: PROHIBITED_CONTENT' } };
      expect((await requestCompletion(opts(async () => reply(status, block)), 'S', 'U')).moderated, String(status)).toBeUndefined();
      expect((await requestCompletion(opts(async () => reply(200, block)), 'S', 'U')).moderated, `${status} in a 200 body`).toBeUndefined();
    }
    const plain = await requestCompletion(opts(async () => reply(200, { error: { code: 403, message: 'guardrail' } })), 'S', 'U');
    expect(plain.moderated, 'a plain 403 in a 200 body').toBeUndefined();
  });

  it("reads OpenRouter's moderation metadata on a 403 inside a 200 body too (one isModeration for both paths)", async () => {
    const res = await requestCompletion(opts(async () => reply(200, { error: { code: 403, message: 'flagged', metadata: { reasons: ['hate'] } } })), 'S', 'U');
    expect(res).toMatchObject({ moderated: true, error: { status: 403, message: 'flagged' } });
    expect(costOf(res)).toBeUndefined(); // inside a 200 reply generation may have started: the hold is charged
  });

  it('pauses for 5 minutes after three failures in a row, then retries', async () => {
    quiet();
    let t = 1_000_000;
    const fetchImpl = vi.fn(async () => reply(402, { error: { code: 402, message: 'Insufficient credits' } }));
    const client = createCompleter(opts(fetchImpl), { now: () => t, budget: unlimited });
    for (let i = 0; i < 3; i += 1) await client.complete('S', 'U');
    expect(client.status()).toBe('paused');
    expect(await client.complete('S', 'U')).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    t += 5 * 60_000;
    expect(client.status()).toBe('ready');
    fetchImpl.mockImplementation(async () => ok('Vael slips in.'));
    expect(await client.complete('S', 'U')).toBe('Vael slips in.');
  });

  it('says when a reply ran out of room (finish_reason length), and never counts it toward the pause (2026-12-18)', async () => {
    quiet();
    const fetchImpl = vi.fn(async () => ok('', 'length'));
    const client = createCompleter(opts(fetchImpl), { budget: unlimited });
    for (let i = 0; i < 4; i++) expect(await client.complete.detailed!('S', 'U')).toEqual({ text: null, moderated: false, truncated: true });
    expect(client.status()).toBe('ready');
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(await client.complete('S', 'U')).toBeNull();

    for (const finish of ['stop', 'content_filter', 'tool_calls']) {
      const other = createCompleter(opts(async () => ok('SAFE', finish)), { budget: unlimited });
      expect((await other.complete.detailed!('S', 'U')).truncated, finish).toBeUndefined();
    }
    const failed = createCompleter(opts(async () => reply(502, { error: { code: 502, message: 'down' } })), { budget: unlimited });
    expect((await failed.complete.detailed!('S', 'U')).truncated).toBeUndefined();
  });

  it('a success resets the failure count', async () => {
    quiet();
    const fail = () => reply(503, { error: { code: 503, message: 'no provider' } });
    const replies = [fail(), fail(), ok('fine'), fail(), fail()];
    const client = createCompleter(opts(async () => replies.shift()!), { budget: unlimited });
    for (let i = 0; i < 5; i += 1) await client.complete('S', 'U');
    expect(client.status()).toBe('ready');
  });
});

describe('costOf', () => {
  it('uses the reported cost, 0 only for an HTTP-level rejection, and unknown for anything else', () => {
    expect(costOf({ text: 'x', finishReason: 'stop', usage: { cost: 0.00006 }, ms: 1 })).toBe(0.00006);
    expect(costOf({ text: null, finishReason: null, error: { status: 402, message: '', beforeGeneration: true }, ms: 1 })).toBe(0);
    for (const status of [null, 200, 408, 429, 502]) {
      // e.g. 429 inside a 200 body: headers were sent, so generation may have started
      expect(costOf({ text: null, finishReason: null, error: { status, message: '' }, ms: 1 })).toBeUndefined();
    }
    expect(costOf({ text: 'x', finishReason: 'stop', ms: 1 })).toBeUndefined(); // no usage reported
    for (const cost of [-0.4, Infinity, NaN]) {
      expect(costOf({ text: 'x', finishReason: 'stop', usage: { cost }, ms: 1 })).toBeUndefined();
    }
  });

  it('marks HTTP 4xx rejections (but not 408, or errors inside a 200 body) as before generation', async () => {
    const rejected = await requestCompletion(opts(async () => reply(429, { error: { code: 429, message: 'slow down' } })), 'S', 'U');
    expect(rejected.error?.beforeGeneration).toBe(true);
    const timeout = await requestCompletion(opts(async () => reply(408, { error: { code: 408, message: 'timeout' } })), 'S', 'U');
    expect(timeout.error?.beforeGeneration).toBeUndefined();
    const inBody = await requestCompletion(opts(async () => reply(200, { error: { code: 429, message: 'mid-stream' } })), 'S', 'U');
    expect(inBody.error).toEqual({ status: 429, message: 'mid-stream' });
  });
});

describe('createCompleter.withTools', () => {
  const NOON = Date.parse('2026-12-12T12:00:00Z');
  const tools = [{ name: 'move', description: 'Go somewhere', parameters: { type: 'object', properties: { destination: { type: 'string' } } } }];
  const budget = () => { const db = new Database(':memory:'); applySchema(db); return createSpendLedger(db, 1); };
  const called = (usd = 0.0001) => reply(200, {
    choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [
      { id: 'c1', type: 'function', function: { name: 'move', arguments: '{"destination":"Refinery"}' } },
    ] } }],
    usage: { prompt_tokens: 10, completion_tokens: 5, cost: usd },
  });

  it('offers the tools, returns the calls, and charges the ledger', async () => {
    const ledger = budget();
    const fetchImpl = vi.fn(async () => called());
    const { complete } = createCompleter(opts(fetchImpl), { now: () => NOON, budget: ledger });
    const r = await complete.withTools!('S', 'U', tools);
    expect(r.calls).toEqual([{ name: 'move', args: { destination: 'Refinery' }, raw: '{"destination":"Refinery"}' }]);
    expect(r.moderated).toBe(false);
    expect(r.truncated).toBeUndefined();
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.tools).toEqual([{ type: 'function', function: tools[0] }]);
    expect(body.tool_choice).toBe('auto');
    expect(ledger.today(NOON).calls).toBe(1);
    // A plain call on the same client offers no tools.
    await complete('S', 'U');
    expect(JSON.parse((fetchImpl.mock.calls[1] as unknown as [string, RequestInit])[1].body as string)).not.toHaveProperty('tools');
  });

  it('says when a tool reply ran out of room (no calls), as the plain call does', async () => {
    const { complete } = createCompleter(opts(async () => ok('', 'length')), { now: () => NOON, budget: budget() });
    expect(await complete.withTools!('S', 'U', tools)).toEqual({ text: null, calls: [], moderated: false, truncated: true });
  });

  it('reports moderation without counting it toward the breaker, and skips the call when paused', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const moderated = () => reply(403, { error: { code: 403, message: 'flagged', metadata: { reasons: ['hate'], flagged_input: 'x' } } });
    const failing = () => reply(500, { error: { code: 500, message: 'down' } });
    const replies = [moderated(), moderated(), moderated(), failing(), failing(), failing()];
    const fetchImpl = vi.fn(async () => replies.shift()!);
    const client = createCompleter(opts(fetchImpl), { now: () => NOON, budget: budget() });
    for (let i = 0; i < 3; i++) expect((await client.complete.withTools!('S', 'U', tools)).moderated).toBe(true);
    expect(client.status()).toBe('ready');
    for (let i = 0; i < 3; i++) await client.complete.withTools!('S', 'U', tools);
    expect(client.status()).toBe('paused');
    expect(await client.complete.withTools!('S', 'U', tools)).toEqual({ text: null, calls: [], moderated: false });
    expect(fetchImpl).toHaveBeenCalledTimes(6);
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
    expect(budget.today(NOON).calls).toBe(2);
    expect(budget.today(NOON).usd).toBeCloseTo(0.00004, 12);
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

  it('skips the call entirely when the budget is spent, reports over-budget, and logs it once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => ok('x'));
    const client = createCompleter(opts(fetchImpl), { now: () => NOON, budget: ledger(0) });
    expect(client.complete.ready?.()).toBe(false);
    expect(await client.complete('S', 'U')).toBeNull();
    expect(await client.complete('S', 'U')).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(client.status()).toBe('over-budget');
    expect(warn.mock.calls.filter(([m]) => String(m).includes('daily budget'))).toHaveLength(1);
  });

  it('charges an error inside a 200 reply (generation may have started) at the hold', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const budget = ledger(1);
    const { complete } = createCompleter(
      opts(async () => reply(200, { error: { code: 429, message: 'mid-stream' } })),
      { now: () => NOON, budget },
    );
    await complete('S', 'U');
    expect(budget.today(NOON).usd).toBeCloseTo(SPEND_HOLD_USD);
  });

  it('ready() turns false once the budget is fully held by calls in flight', async () => {
    let release!: () => void;
    const pending = new Promise<Response>((r) => { release = () => r(ok('Vael slips in.')); });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const client = createCompleter(opts(() => pending), { now: () => NOON, budget: ledger(SPEND_HOLD_USD * 1.5) });
    const first = client.complete('S', 'U');
    expect(client.complete.ready?.()).toBe(false);
    release();
    await first;
    expect(client.complete.ready?.()).toBe(true);
  });
});

describe('createSharedClient (the production wiring)', () => {
  const NOON = Date.parse('2026-12-12T12:00:00Z');
  const cfg = { apiKey: 'sk-test', model: 'anthropic/claude-haiku-5.5', budgetUsd: 1 };
  function metaDb() {
    const db = new Database(':memory:');
    applySchema(db);
    return db;
  }

  it('records every call in the ledger it was given', async () => {
    vi.useFakeTimers({ now: NOON, toFake: ['Date'] });
    try {
      const db = metaDb();
      const { client, ledger } = createSharedClient(cfg, db, async () => ok('Vael slips in.'));
      await client.complete('S', 'U');
      expect(ledger.today(NOON)).toMatchObject({ calls: 1 });
      expect(createSpendLedger(db, 1).today(NOON).usd).toBeCloseTo(0.00002); // persisted in that DB
    } finally {
      vi.useRealTimers();
    }
  });

  it('makes no call at all with a budget of 0', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => ok('x'));
    const { client } = createSharedClient({ ...cfg, budgetUsd: 0 }, metaDb(), fetchImpl);
    expect(await client.complete('S', 'U')).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
