/**
 * The narrator's connection to a language model, through OpenRouter's
 * OpenAI-compatible chat completions API — so the model is a config choice
 * (AI_MODEL), not a code change. Uses plain fetch; no SDK.
 */
import { getDb } from '../db/connection.js';
import type { Db } from '../types.js';
import { createSpendLedger, type SpendBudget, type SpendToday } from './spend.js';

/** One prompt in, one line of text out — or null when there's nothing usable. */
export type Completer = ((system: string, user: string) => Promise<string | null>) & {
  /**
   * Whether a call made right now would actually go out (not disabled, paused
   * or over budget). Synchronous, so a caller that checks it, spends its own
   * counters and then calls — with no await in between — can't spend them on a
   * call that gets skipped.
   */
  ready?: () => boolean;
};

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
/** Flavor text isn't worth waiting for: one attempt, then the static line. */
export const LIVE_TIMEOUT_MS = 6_000;

const BREAKER_THRESHOLD = 3;
const BREAKER_COOLDOWN_MS = 5 * 60_000;

export interface LlmOptions {
  apiKey: string;
  model: string;
  /** OpenRouter `reasoning.effort` ('none', 'minimal', 'low', …). Omitted when unset: model default. */
  reasoningEffort?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  /** Functions the model may call instead of (or as well as) replying in text. */
  tools?: ToolSpec[];
  /** OpenAI-style `tool_choice`; omitted when unset (the provider's default, usually 'auto'). */
  toolChoice?: 'auto' | 'required' | 'none';
}

/** A function the model may call; `parameters` is a JSON Schema object. */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/**
 * One function call from the model. `args` is null when the arguments weren't a
 * JSON object (malformed or truncated); `raw` keeps what was sent either way.
 * Never trust `args` — check every value against what's actually possible.
 */
export interface ToolCall {
  name: string;
  args: Record<string, unknown> | null;
  raw: string;
}

export interface CompletionResult {
  /** The reply text, only when the model finished normally. */
  text: string | null;
  finishReason: string | null;
  /**
   * Absent on success. `status` is the HTTP status (or the error code inside a
   * 200 body), null for a network error / timeout. `beforeGeneration` marks an
   * HTTP-level 4xx rejection (not 408): nothing was generated, so nothing billed.
   */
  error?: { status: number | null; message: string; beforeGeneration?: true };
  usage?: { promptTokens?: number; completionTokens?: number; reasoningTokens?: number; cost?: number };
  /** Function calls the model made, in order (only when the request offered tools). */
  toolCalls?: ToolCall[];
  ms: number;
}

interface ChatResponse {
  error?: { code?: number; message?: string };
  choices?: {
    finish_reason?: string | null;
    message?: { content?: unknown; tool_calls?: { function?: { name?: unknown; arguments?: unknown } }[] };
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    cost?: number | null;
    completion_tokens_details?: { reasoning_tokens?: number };
  };
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string' ? part.text : ''))
      .join('');
  }
  return '';
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** The model's function calls, defensively: arguments arrive as a JSON string (or, from some providers, an object). */
function parseToolCalls(calls: unknown): ToolCall[] | undefined {
  if (!Array.isArray(calls) || calls.length === 0) return undefined;
  const out: ToolCall[] = [];
  for (const call of calls) {
    const fn = isPlainObject(call) && isPlainObject(call.function) ? call.function : undefined;
    if (!fn || typeof fn.name !== 'string') continue;
    const rawArgs = fn.arguments;
    const raw = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs ?? null);
    let args: Record<string, unknown> | null = null;
    if (isPlainObject(rawArgs)) args = rawArgs;
    else if (typeof rawArgs === 'string') {
      try {
        const parsed: unknown = JSON.parse(rawArgs.trim() === '' ? '{}' : rawArgs);
        if (isPlainObject(parsed)) args = parsed;
      } catch {
        // Malformed or truncated: args stays null; raw shows what came back.
      }
    }
    out.push({ name: fn.name, args, raw });
  }
  return out.length ? out : undefined;
}

/** One raw call. Never throws; failures come back in `error`. The smoke script prints all of this. */
export async function requestCompletion(opts: LlmOptions, system: string, user: string): Promise<CompletionResult> {
  const started = Date.now();
  const doFetch = opts.fetch ?? fetch;
  const body: Record<string, unknown> = {
    model: opts.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    // Roomy enough for a reasoning model's thinking before its one sentence.
    max_tokens: 1024,
  };
  if (opts.reasoningEffort) body.reasoning = { effort: opts.reasoningEffort, exclude: true };
  if (opts.tools?.length) {
    body.tools = opts.tools.map((t) => ({ type: 'function', function: t }));
    if (opts.toolChoice) body.tool_choice = opts.toolChoice;
  }
  try {
    const res = await doFetch(OPENROUTER_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opts.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? LIVE_TIMEOUT_MS),
    });
    if (!res.ok) {
      // Error bodies may not be JSON (a proxy's HTML page); the status is what matters.
      const json = (await res.json().catch(() => ({}))) as ChatResponse;
      const rejected = res.status >= 400 && res.status < 500 && res.status !== 408;
      return {
        text: null,
        finishReason: null,
        error: {
          status: res.status,
          message: json.error?.message ?? res.statusText,
          ...(rejected ? { beforeGeneration: true as const } : {}),
        },
        ms: Date.now() - started,
      };
    }
    // Headers can arrive before generation ends, so the timeout may fire during
    // this read; it (or malformed JSON) throws to the catch below as a failure.
    const json = (await res.json()) as ChatResponse;
    const ms = Date.now() - started;
    if (json.error) {
      return { text: null, finishReason: null, error: { status: json.error.code ?? 500, message: json.error.message ?? 'error' }, ms };
    }
    const choice = json.choices?.[0];
    if (!choice) return { text: null, finishReason: null, error: { status: 200, message: 'reply had no choices' }, ms };
    const finishReason = choice.finish_reason ?? null;
    const u = json.usage;
    const usage = u && {
      promptTokens: u.prompt_tokens,
      completionTokens: u.completion_tokens,
      reasoningTokens: u.completion_tokens_details?.reasoning_tokens,
      cost: u.cost ?? undefined,
    };
    if (finishReason === 'error') {
      return { text: null, finishReason, error: { status: 200, message: 'generation failed mid-reply' }, usage, ms };
    }
    // Truncation, content filters and anything unexpected all mean "use the static line".
    const text = finishReason === 'stop' ? contentText(choice.message?.content).trim() || null : null;
    const toolCalls = opts.tools?.length ? parseToolCalls(choice.message?.tool_calls) : undefined;
    return { text, finishReason, usage, ms, ...(toolCalls ? { toolCalls } : {}) };
  } catch (err) {
    const message = err instanceof Error && err.name === 'TimeoutError' ? 'timed out' : String(err);
    return { text: null, finishReason: null, error: { status: null, message }, ms: Date.now() - started };
  }
}

export type ClientStatus = 'ready' | 'paused' | 'disabled' | 'over-budget';

/**
 * What a finished call cost, as far as we know: OpenRouter's reported cost (if
 * it's a sane number); 0 for an HTTP-level 4xx rejection (nothing generated);
 * otherwise unknown — timeouts, network errors, 5xx, 408, and errors inside a
 * 200 reply (headers were sent, so generation may have started) can be billed.
 */
export function costOf(res: CompletionResult): number | undefined {
  const cost = res.usage?.cost;
  if (typeof cost === 'number' && Number.isFinite(cost) && cost >= 0) return cost;
  if (res.error?.beforeGeneration) return 0;
  return undefined;
}

/**
 * A completer with a circuit breaker and a spend budget. A rejected key (401)
 * disables it until restart. Three failed calls in a row (out of credits, rate
 * limits, outages, a bad model name, moderation blocks) pause it for 5 minutes,
 * so lines don't each wait out a timeout or spend the cap. A moderation block
 * (403) is about the content, not the key, so it never disables. Every call
 * reserves a hold on the budget first and settles its cost after; when the
 * budget can't cover a call, the call is skipped. The budget is required, so no
 * caller can make an uncounted call.
 */
export function createCompleter(
  opts: LlmOptions,
  deps: { budget: SpendBudget; now?: () => number },
) {
  const now = deps.now ?? Date.now;
  const budget = deps.budget;
  let disabled = false;
  let failures = 0;
  let pausedUntil = 0;

  function status(): ClientStatus {
    if (disabled) return 'disabled';
    if (budget.isExhausted(now())) return 'over-budget';
    if (now() < pausedUntil) return 'paused';
    if (pausedUntil !== 0) {
      pausedUntil = 0;
      failures = 0;
    }
    return 'ready';
  }

  const complete: Completer = async (system, user) => {
    // Everything up to the request runs synchronously (see Completer.ready).
    if (status() !== 'ready') return null;
    const hold = budget.tryReserve(now());
    if (hold === null) return null;
    const res = await requestCompletion(opts, system, user);
    budget.settle(hold, costOf(res), now());
    if (!res.error) {
      failures = 0;
      return res.text;
    }
    const { status: code, message } = res.error;
    if (code === 401) {
      disabled = true;
      console.error(`AI narration disabled: OpenRouter rejected the API key (${message}).`);
    } else {
      failures += 1;
      if (code === 402) console.warn('AI narration: the OpenRouter account is out of credits.');
      if (code === 403) console.warn(`AI narration: a line was blocked by moderation (${message}).`);
      if (failures === BREAKER_THRESHOLD) {
        pausedUntil = now() + BREAKER_COOLDOWN_MS;
        console.warn(
          `AI narration paused for 5 minutes after ${BREAKER_THRESHOLD} failed calls (last: ${code ?? 'network'} ${message}).`,
        );
      }
    }
    return null;
  };
  complete.ready = () => status() === 'ready';

  return { complete, status };
}

export interface SharedClient {
  client: ReturnType<typeof createCompleter>;
  ledger: ReturnType<typeof createSpendLedger>;
}

/**
 * The production wiring: a completer guarded by the bot-wide ledger in the
 * `metaDb` (the `_meta` database, so it spans every server and survives
 * restarts). Separate from the env lookup so tests can check the guard is on.
 */
export function createSharedClient(
  cfg: { apiKey: string; model: string; reasoningEffort?: string; budgetUsd: number },
  metaDb: Db,
  fetchImpl?: typeof fetch,
): SharedClient {
  const ledger = createSpendLedger(metaDb, cfg.budgetUsd);
  const client = createCompleter(
    { apiKey: cfg.apiKey, model: cfg.model, reasoningEffort: cfg.reasoningEffort, fetch: fetchImpl },
    { budget: ledger },
  );
  return { client, ledger };
}

let shared: SharedClient | null | undefined;

async function sharedClient(): Promise<SharedClient | null> {
  if (shared === undefined) {
    // Loaded lazily: env.ts throws at import without DISCORD_TOKEN, and the test
    // suite imports the adapters that reference this module.
    const { env } = await import('../lib/env.js');
    shared = env.OPENROUTER_API_KEY
      ? createSharedClient(
        {
          apiKey: env.OPENROUTER_API_KEY,
          model: env.AI_MODEL,
          reasoningEffort: env.AI_REASONING_EFFORT,
          budgetUsd: env.AI_DAILY_BUDGET_USD,
        },
        getDb('_meta'),
      )
      : null;
  }
  return shared;
}

/** For GM status: whether the model can be reached right now, and if not, why. */
export async function narrationClientStatus(): Promise<ClientStatus | 'no-key'> {
  const s = await sharedClient();
  return s ? s.client.status() : 'no-key';
}

/** Bot-wide AI spend so far today (UTC), or null when no key is configured. */
export async function aiSpendToday(now: number = Date.now()): Promise<SpendToday | null> {
  const s = await sharedClient();
  return s ? s.ledger.today(now) : null;
}

/**
 * The shared completer, or null when there's no key, the key was rejected, the
 * daily budget is spent, or it's paused — so callers fall back to static text
 * without spending any server's daily cap.
 */
export async function getCompleter(): Promise<Completer | null> {
  const s = await sharedClient();
  return s && s.client.status() === 'ready' ? s.client.complete : null;
}
