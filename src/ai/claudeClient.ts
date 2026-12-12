import Anthropic from '@anthropic-ai/sdk';

/** One prompt in, one line of text out — or null when there's nothing usable. */
export type Completer = (system: string, user: string) => Promise<string | null>;

const BREAKER_THRESHOLD = 3;
const BREAKER_COOLDOWN_MS = 5 * 60_000;

let client: Anthropic | null | undefined;
let model = '';
let consecutiveFailures = 0;
let pausedUntil = 0;

function recordFailure(reason: string): void {
  consecutiveFailures += 1;
  if (consecutiveFailures === BREAKER_THRESHOLD) {
    pausedUntil = Date.now() + BREAKER_COOLDOWN_MS;
    console.warn(`AI narration paused for 5 minutes after ${BREAKER_THRESHOLD} failed calls (last: ${reason}).`);
  }
}

/** For GM status: whether narration can reach the API right now, and if not, why. */
export async function narrationClientStatus(): Promise<'ready' | 'no-key' | 'paused'> {
  if (Date.now() < pausedUntil) return 'paused';
  return (await getCompleter()) ? 'ready' : 'no-key';
}

/**
 * The shared Claude completer, or null when no API key is configured (or the
 * key was rejected), in which case every narration falls back to static text.
 * After repeated failures it skips calls for a few minutes instead of making
 * every line wait out a timeout.
 */
export async function getCompleter(): Promise<Completer | null> {
  // Paused: return nothing, so callers fall back without spending the daily cap.
  if (Date.now() < pausedUntil) return null;
  if (pausedUntil !== 0) {
    pausedUntil = 0;
    consecutiveFailures = 0;
  }
  if (client === undefined) {
    // Loaded lazily: env.ts throws at import without DISCORD_TOKEN, and the test
    // suite imports the adapters that reference this module.
    const { env } = await import('../lib/env.js');
    model = env.AI_MODEL;
    // Flavor text isn't worth waiting for: one short attempt, then fall back.
    client = env.ANTHROPIC_API_KEY
      ? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 0, timeout: 4_000 })
      : null;
  }
  const c = client;
  if (!c) return null;
  return async (system, user) => {
    try {
      const res = await c.messages.create({
        model,
        max_tokens: 1024,
        system,
        output_config: { effort: 'low' },
        messages: [{ role: 'user', content: user }],
      });
      consecutiveFailures = 0;
      // Refusals, truncation and anything unexpected all mean "use the static line".
      if (res.stop_reason !== 'end_turn') return null;
      const text = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      return text || null;
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
        console.error(`AI narration disabled: the API key was rejected (${err.status}).`);
        client = null;
      } else if (err instanceof Anthropic.APIError) {
        recordFailure(`${err.status ?? 'network'} ${err.message}`);
      } else {
        recordFailure(String(err));
      }
      return null;
    }
  };
}
