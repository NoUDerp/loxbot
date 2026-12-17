/**
 * `/do` end to end: the gate, the scene, the pipeline, and the one public line
 * in the player's location channel. Discord specifics (questions, sending) are
 * passed in, so this runs in tests without a client.
 */
import { openDoGate, withDoGate, GATE_REPLIES } from '../ai/do/gate.js';
import { executeDoAction, type DoHooks } from '../ai/do/execute.js';
import { runDo, type DoAsk } from '../ai/do/run.js';
import { buildDoScene } from '../ai/do/scene.js';
import type { AiClients } from '../ai/llmClient.js';
import { getWorldAiName } from '../db/repositories/config.js';
import type { Db, MovementDeps } from '../types.js';
import { vehicleFare } from '../world/depart.js';

/**
 * Whether a player's own blocked words count as strikes. Off until the benign
 * false-block check (plan task 10) shows ordinary play isn't blocked.
 */
export const DO_STRIKES = false;

export interface DoFlowDeps {
  db: Db;
  userId: string;
  text: string;
  ai: AiClients | null;
  movement: MovementDeps;
  ask: DoAsk;
  /** The commands' after-effects (wanted role, public lines, mod feed) and the other player's trade answer. */
  hooks: DoHooks;
  /** Send an AI-written line to a channel (pings blocked); whether it was sent. */
  post: (channelId: string, text: string) => Promise<boolean>;
  rng?: () => number;
}

/**
 * A `/do`'s private reply; `retryAt` (the movement clock, ms) when it was only
 * the per-player wait. An empty reply: nothing to say beyond the posted line, so
 * the reply is removed.
 */
export interface DoOutcome { reply: string; retryAt?: number }

/** A `/do` whose only answer was its public line, when that line couldn't be posted. */
export const NOT_POSTED = "That couldn't be posted in the channel.";

/** Runs a `/do` and returns the private reply. */
export async function performDo(d: DoFlowDeps): Promise<string> {
  return (await performDoOutcome(d)).reply;
}

/** Runs a `/do`; says when to try again if the per-player wait stopped it. */
export async function performDoOutcome(d: DoFlowDeps): Promise<DoOutcome> {
  const { db, userId, ai } = d;
  const now = d.movement.now();
  const gate = openDoGate(db, userId, ai, now);
  if (!gate.ok) return gate.retryAt === undefined ? { reply: gate.reply } : { reply: gate.reply, retryAt: gate.retryAt };
  const reply = await withDoGate(gate, async () => {
    const scene = buildDoScene(db, userId, now);
    if (!scene || !ai) return GATE_REPLIES.unregistered;
    const result = await runDo({
      db, scene, now, text: d.text,
      voice: getWorldAiName(db),
      interpreter: ai.narrator,
      narrator: ai.narrator,
      classifiers: ai.safety,
      ask: d.ask,
      execute: (action) => executeDoAction(scene, action, { movement: d.movement, now: d.movement.now(), rng: d.rng ?? Math.random, ask: d.ask, hooks: d.hooks }),
      vehicleFare: (placeId) => vehicleFare(db, userId, placeId),
      strikePlayer: DO_STRIKES,
    });
    const posted = result.publicPost ? await d.post(scene.locationId, result.publicPost) : false;
    if (result.privateReply) return result.privateReply;
    return posted ? '' : NOT_POSTED;
  });
  return { reply };
}
