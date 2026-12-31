/**
 * `/do` end to end: the gate, the scene, the pipeline, and the one public line
 * in the player's location channel. Discord specifics (questions, sending) are
 * passed in, so this runs in tests without a client.
 */
import type { EmbedBuilder } from 'discord.js';
import { guideGate, openDoGate, supersedeWaitingDo, withDoGate, GATE_REPLIES } from '../ai/do/gate.js';
import { describeScene, executeDoAction, type DoHooks } from '../ai/do/execute.js';
import { doGuide, type DoMode } from '../ai/do/guide.js';
import { runDo, type DoAsk } from '../ai/do/run.js';
import { TEMPLATES } from '../ai/do/prompts.js';
import { buildDoScene } from '../ai/do/scene.js';
import type { AiClients } from '../ai/llmClient.js';
import { getWorldAiName } from '../db/repositories/config.js';
import type { Db, MovementDeps } from '../types.js';
import { vehicleFare } from '../world/depart.js';
import { noteTalk } from '../world/familiarity.js';
import { noteWhereActed, notInRoomReason, stillIn } from '../world/roomPresence.js';
import { sendNarration } from './aiIdentity.js';
import { namesInNarration } from './narratedLine.js';
import { lookEmbed } from './lookCard.js';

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
  /**
   * Send a line to a channel (pings blocked); whether it was sent. `quiet`: a glance (2026-12-19), a card of its bold
   * icon line (2026-12-29). `keep`: given only with the narrator's line, the names it had to keep; that line is raw, and
   * its names are escaped when posted. A game line comes without it, already escaped (fifth review, 2026-12-30).
   */
  post: (channelId: string, text: string, quiet?: boolean, ping?: string, summary?: string, keep?: readonly string[]) => Promise<boolean>;
  rng?: () => number;
  /** `rp`: `/rp` or `/roleplay`, roleplay only (2026-12-19). */
  mode?: DoMode;
  /** The channel the command was typed in (2026-12-20): a room's thread the player isn't in is refused. */
  typedIn?: string;
}

/**
 * A `/do`'s private reply; `retryAt` (the movement clock, ms) when it was only
 * the per-player wait; `embeds`, a look's card. An empty reply with no card:
 * nothing to say beyond the posted line, so the reply is removed.
 */
export interface DoOutcome {
  reply: string;
  retryAt?: number;
  embeds?: EmbedBuilder[];
  /** More private messages after the reply (a long map). */
  more?: string[];
  /** Open the `/profile` editor on the reply (2026-12-18). */
  profileEditor?: true;
}

/** A `/do` whose only answer was its public line, when that line couldn't be posted. */
export const NOT_POSTED = "That couldn't be posted in the channel.";

/**
 * `deps.post` for a real client: the location's channel, if the bot can send
 * there. A line goes as a card (kept for the scene so far). The narrator's (it
 * comes with `keep`) has every character's name in it and the names it had to
 * keep escaped (review, 2026-12-30: story memory keeps names as typed); a game
 * line is posted as written, already escaped (fifth review); a glance (a visible act's line, 2026-12-19) as a card of its bold icon
 * line, kept for nothing and pinging no one (2026-12-29). Whether it was sent.
 */
export function channelPoster(channels: { fetch(id: string): Promise<unknown> }, db: Db): DoFlowDeps['post'] {
  return async (channelId, line, quiet, ping, summary, keep) => {
    const channel = (await channels.fetch(channelId).catch(() => null)) as { isSendable?: () => boolean; send(options: never): Promise<unknown> } | null;
    if (!channel || typeof channel.isSendable !== 'function' || !channel.isSendable()) return false;
    return (quiet ? await sendNarration(channel, db, `**${line}**`, { remember: false }) : await sendNarration(channel, db, keep ? namesInNarration(db, line, keep) : line, { ...(ping ? { ping } : {}), ...(summary ? { summary } : {}) })) !== null;
  };
}

/** Discord's limit on one message. */
const MESSAGE_MAX = 2000;

/**
 * An empty `/do` (2026-12-19): for `/do` and `/i`, where you are (the look
 * around it always gave), then the guide; for `/rp` and `/roleplay`, the guide.
 * No AI, nothing posted, no wait used.
 */
export function performDoGuide(db: Db, userId: string, mode: DoMode, now: number): DoOutcome {
  const stop = guideGate(db, userId);
  if (stop) return { reply: stop };
  const scene = buildDoScene(db, userId, now);
  const guide = doGuide(db, mode, scene);
  if (mode === 'rp' || !scene) return { reply: guide };
  const look = describeScene(scene);
  const both = `${look}\n\n${guide}`;
  return both.length <= MESSAGE_MAX ? { reply: both } : { reply: look, more: [guide] };
}

/** Runs a `/do` and returns the private reply. */
export async function performDo(d: DoFlowDeps): Promise<string> {
  return (await performDoOutcome(d)).reply;
}

/** Runs a `/do`; says when to try again if the per-player wait stopped it. */
export async function performDoOutcome(d: DoFlowDeps): Promise<DoOutcome> {
  const { db, userId, ai } = d;
  const now = d.movement.now();
  // Typed in a private room's thread they can't be in (locked, no key, another place): nothing is run there,
  // nor in the main area instead, where its line would post for all to see (2026-12-20).
  // Acting there (a Try again too, which the router doesn't see) puts them in that room, or back in the main area.
  if (d.typedIn) noteWhereActed(db, userId, d.typedIn, now);
  const outside = d.typedIn ? notInRoomReason(db, userId, d.typedIn) : null;
  if (outside) return { reply: `${outside} Nothing was done.` };
  let gate = openDoGate(db, userId, ai, now);
  // Theirs in flight only waiting on an answer (2026-12-21): stop it, as no answer, and take its place once it
  // lets go. Thinking or acting: still under way. The wait between /dos and the budget apply as usual.
  let at = now;
  if (!gate.ok && gate.busy) {
    const freed = supersedeWaitingDo(db, userId, now);
    if (freed === 'limit') return { reply: GATE_REPLIES.limit };
    if (freed && await settlesWithin(freed, SUPERSEDE_WAIT_MS)) {
      at = d.movement.now();
      gate = openDoGate(db, userId, ai, at);
    }
  }
  if (!gate.ok) return gate.retryAt === undefined ? { reply: gate.reply } : { reply: gate.reply, retryAt: gate.retryAt };
  const held = gate;
  // Each question this /do asks can be stopped by a newer one: it ends as no answer, and the reply says why.
  let stopped = false;
  const waitFor = async <T>(asking: (signal: AbortSignal) => Promise<T>, noAnswer: (v: T) => boolean): Promise<T> => {
    const controller = new AbortController();
    const done = held.waiting(() => controller.abort());
    try {
      const answer = await asking(controller.signal);
      if (controller.signal.aborted && noAnswer(answer)) stopped = true;
      return answer;
    } finally {
      done();
    }
  };
  const ask: DoAsk = {
    choice: (question, labels) => waitFor((signal) => d.ask.choice(question, labels, signal), (v) => v === null),
    yesNo: (question) => waitFor((signal) => d.ask.yesNo(question, signal), (v) => v === null),
  };
  const hooks: DoHooks = {
    ...d.hooks,
    askOther: (other, at, question, timeoutMs) => waitFor((signal) => d.hooks.askOther(other, at, question, timeoutMs, signal), (v) => v === 'timeout'),
  };
  const out = await withDoGate(gate, () => runAndPost({ ...d, ask, hooks }, at));
  return stopped ? { ...out, reply: [out.reply, TEMPLATES.superseded].filter(Boolean).join('\n') } : out;
}

/** How long a newer /do waits for a stopped one to let go before saying it's still under way. */
export const SUPERSEDE_WAIT_MS = 5_000;

const settlesWithin = (p: Promise<void>, ms: number): Promise<boolean> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    void p.then(() => { clearTimeout(timer); resolve(true); });
  });

/** Inside the gate: the scene, the pipeline, and the one public line. */
async function runAndPost(d: DoFlowDeps, now: number): Promise<DoOutcome> {
  const { db, userId, ai } = d;
  const scene = buildDoScene(db, userId, now);
  if (!scene || !ai) return { reply: GATE_REPLIES.unregistered };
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
    ...(d.mode ? { mode: d.mode } : {}),
  });
  // In a private room, its thread (2026-12-20).
  // A gift's recipient, pinged only if still there now the line is written (review, 2026-12-21).
  const ping = result.ping && stillIn(db, result.ping, scene.channelId) ? result.ping : undefined;
  const posted = result.publicPost
    // Only the narrator's line is raw, its names escaped when posted; a plain line comes escaped (sixth review).
    ? await d.post(scene.channelId, result.publicPost, result.quiet, ping, result.summary, result.stage === 'narrated' ? result.keep ?? [] : undefined)
    : false;
  // A /do others saw is talk, as a message is (2026-12-21). Not a visible act's short line, a glance (2026-12-19),
  // nor a look's notice: a look counts as /look does, on its own (review).
  if (posted && !result.card && !result.quiet) noteTalk(db, userId, { channelId: scene.channelId, locationId: scene.locationId }, d.movement.now());
  // A look's card is its answer, whatever was posted (2026-12-17).
  if (result.card) return { reply: result.privateReply, embeds: [lookEmbed(result.card, getWorldAiName(db))] };
  if (result.profileEditor) return { reply: result.privateReply, profileEditor: true };
  if (result.privateReply) return { reply: result.privateReply, ...(result.more ? { more: result.more } : {}) };
  return { reply: posted ? '' : NOT_POSTED };
}
