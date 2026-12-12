/**
 * The narrator's connection to a language model, through OpenRouter's
 * OpenAI-compatible chat completions API — so the model is a config choice
 * (AI_MODEL), not a code change. Uses plain fetch; no SDK.
 */

/** One prompt in, one line of text out — or null when there's nothing usable. */
export type Completer = (system: string, user: string) => Promise<string | null>;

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
}

export interface CompletionResult {
  /** The reply text, only when the model finished normally. */
  text: string | null;
  finishReason: string | null;
  /** HTTP status, or null for a network error / timeout. Absent on success. */
  error?: { status: number | null; message: string };
  usage?: { promptTokens?: number; completionTokens?: number; reasoningTokens?: number; cost?: number };
  ms: number;
}

interface ChatResponse {
  error?: { code?: number; message?: string };
  choices?: { finish_reason?: string | null; message?: { content?: unknown } }[];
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
      return {
        text: null,
        finishReason: null,
        error: { status: res.status, message: json.error?.message ?? res.statusText },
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
    return { text, finishReason, usage, ms };
  } catch (err) {
    const message = err instanceof Error && err.name === 'TimeoutError' ? 'timed out' : String(err);
    return { text: null, finishReason: null, error: { status: null, message }, ms: Date.now() - started };
  }
}

export type ClientStatus = 'ready' | 'paused' | 'disabled';

/**
 * A completer with a circuit breaker. A rejected key (401) disables it until
 * restart. Three failed calls in a row (out of credits, rate limits, outages, a
 * bad model name, moderation blocks) pause it for 5 minutes, so lines don't each
 * wait out a timeout or spend the cap. A moderation block (403) is about the
 * content, not the key, so it never disables.
 */
export function createCompleter(opts: LlmOptions, now: () => number = Date.now) {
  let disabled = false;
  let failures = 0;
  let pausedUntil = 0;

  function status(): ClientStatus {
    if (disabled) return 'disabled';
    if (now() < pausedUntil) return 'paused';
    if (pausedUntil !== 0) {
      pausedUntil = 0;
      failures = 0;
    }
    return 'ready';
  }

  const complete: Completer = async (system, user) => {
    if (status() !== 'ready') return null;
    const res = await requestCompletion(opts, system, user);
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

  return { complete, status };
}

let shared: ReturnType<typeof createCompleter> | null | undefined;

async function sharedClient() {
  if (shared === undefined) {
    // Loaded lazily: env.ts throws at import without DISCORD_TOKEN, and the test
    // suite imports the adapters that reference this module.
    const { env } = await import('../lib/env.js');
    shared = env.OPENROUTER_API_KEY
      ? createCompleter({ apiKey: env.OPENROUTER_API_KEY, model: env.AI_MODEL, reasoningEffort: env.AI_REASONING_EFFORT })
      : null;
  }
  return shared;
}

/** For GM status: whether narration can reach the model right now, and if not, why. */
export async function narrationClientStatus(): Promise<ClientStatus | 'no-key'> {
  const client = await sharedClient();
  return client ? client.status() : 'no-key';
}

/**
 * The shared completer, or null when there's no key, the key was rejected, or
 * it's paused — so callers fall back to static text without spending the
 * daily cap.
 */
export async function getCompleter(): Promise<Completer | null> {
  const client = await sharedClient();
  return client && client.status() === 'ready' ? client.complete : null;
}
