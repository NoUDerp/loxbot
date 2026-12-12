/**
 * The `/do` pipeline: screen what the player typed → the interpreter picks one
 * tool → code checks it against the scene → any question or confirmation is
 * asked privately with fixed text → the game runs it → the narrator writes from
 * the facts → the output pass → one public line. The only AI-written text a
 * player can see is narration (or a screened summary inside the plain line)
 * that passed the output pass. Every `/do` leaves one audit row. Dependencies
 * are injected; the caller has already passed the gate (limits, cooldown).
 */
import { recordAudit, type AuditOutcome } from '../../db/repositories/aiAudit.js';
import { getPlayer } from '../../db/repositories/players.js';
import type { Db } from '../../types.js';
import type { Completer } from '../llmClient.js';
import { alertMods } from '../safety/alerts.js';
import { profileTextProblem } from '../safety/blocklist.js';
import { GORE_LABEL, type SafetyClassifier } from '../safety/classifier.js';
import { checkAiOutput, screenPlayerText, type SafetyVerdict } from '../safety/guard.js';
import { recordFlag, recordStrike } from '../safety/strikes.js';
import type { DoOutcome, RunnableAction } from './execute.js';
import { clarifyQuestion, confirmDrop, confirmVehicle, interpreterPrompt, narratorPrompt, optionLabel, TEMPLATES } from './prompts.js';
import { sceneText, type DoScene } from './scene.js';
import { doTools, parseDoCall, type DoAction } from './tools.js';

/** A screened "how or why" (or roleplay summary) can be at most this long. */
export const MANNER_MAX_CHARS = 120;
export const DO_NARRATION_MAX_CHARS = 600;

const PAUSE_ALERT = '⏸️ AI paused on this server for an hour after repeated safety flags. `/ai resume` lifts it early.';

/** Private questions; null = no answer in time. */
export interface DoAsk {
  choice(question: string, labels: string[]): Promise<number | null>;
  yesNo(question: string): Promise<boolean | null>;
}

export interface RunDoDeps {
  db: Db;
  scene: DoScene;
  text: string;
  now: number;
  /** The server's world AI name (The Curious unless renamed). */
  voice: string;
  interpreter: Completer;
  narrator: Completer;
  classifiers: SafetyClassifier[];
  ask: DoAsk;
  execute: (action: RunnableAction) => Promise<DoOutcome>;
  vehicleFare: (placeId: string) => number | null;
  /** Count the player's own blocked words as strikes (off until the false-block check). */
  strikePlayer?: boolean;
}

export type DoStage =
  | 'input-blocked' | 'unavailable' | 'interpreter-moderated' | 'no-action' | 'ask' | 'refused'
  | 'manner-blocked' | 'timed-out' | 'declined' | 'moved' | 'done' | 'narrated' | 'fallback' | 'silent';

export interface DoResult {
  stage: DoStage;
  privateReply: string;
  /** The channel post — narration or a plain line, plus any subtext — or null. */
  publicPost: string | null;
}

const reasonsOf = (v: SafetyVerdict) => ({
  reasons: v.reasons,
  ...(v.classifier ? { classifier: v.classifier } : {}),
});
const categories = (v: SafetyVerdict) => [
  ...v.reasons,
  ...(v.classifier?.filter((c) => c.verdict === 'unsafe').map((c) => c.category ?? 'unsafe') ?? []),
].join('; ');

/**
 * Whether a flag is only about gore. Fights and hunts are ordinary in a game
 * (Discord's violent-content rule is written about real violence; it doesn't
 * address fiction), so these flags don't alert the mods or count a strike, and
 * a player's gore-only text goes on to the interpreter (whose refusal rule,
 * the manner check, the narrator's rules and the output pass keep gore out of
 * what's posted). Only the gore rule's own label (as classifiers echo it,
 * possibly cut short) counts, and only when every other classifier answered
 * SAFE: any other or missing category, a classifier error, or a blocklist hit
 * is not "only gore".
 */
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').replace(/[\s,;:.]+$/, '').trim();
const GORE_PARTS = new Set(['gore', 'graphic violence', 'cruelty to animals']);
const goreCategory = (category: string | undefined) => {
  const c = norm(category ?? '');
  return GORE_PARTS.has(c) || (c.startsWith('gore') && GORE_LABEL.startsWith(c));
};
export function onlyGore(v: SafetyVerdict): boolean {
  const verdicts = v.classifier ?? [];
  return (
    verdicts.some((c) => c.verdict === 'unsafe') &&
    v.reasons.every((r) => r === 'classifier: unsafe') &&
    verdicts.every((c) => c.verdict === 'safe' || (c.verdict === 'unsafe' && goreCategory(c.category)))
  );
}

/** What the audit keeps of an action (names and kinds, no ids). */
function describe(a: DoAction): unknown {
  switch (a.kind) {
    case 'move': return { kind: a.kind, place: a.place, method: a.method, manner: a.manner };
    case 'pick_up': case 'drop': return { kind: a.kind, item: a.item.name, quantity: a.quantity, manner: a.manner };
    case 'consume': return { kind: a.kind, item: a.item.name, verb: a.verb, manner: a.manner };
    case 'hunt': return { kind: a.kind, creature: a.creature, manner: a.manner };
    case 'harvest': return { kind: a.kind, method: a.method, resource: a.resource, manner: a.manner };
    case 'clarify': return { kind: a.kind, action: a.action, options: a.options.map(optionLabel) };
    default: return a;
  }
}

export async function runDo(d: RunDoDeps): Promise<DoResult> {
  const { db, scene, now } = d;
  const log: Record<string, unknown> = {};
  let output: string | null = null;
  const finish = (stage: DoStage, privateReply: string, publicPost: string | null, outcome: AuditOutcome): DoResult => {
    recordAudit(db, { at: now, kind: 'do', userId: scene.userId, locationId: scene.locationId, input: d.text, output, verdict: { stage, ...log }, outcome });
    return { stage, privateReply, publicPost };
  };
  const at = `at <#${scene.locationId}>`;
  /** The player's own words were flagged: a strike once enabled; mods hear of it — unless it was only violence. */
  const playerFlag = async (what: string, v?: SafetyVerdict, outcome = 'was refused') => {
    if (v && onlyGore(v)) return;
    if (d.strikePlayer) {
      const r = recordStrike(db, scene.userId, now);
      if (r.blocked) await alertMods(db, `🚫 <@${scene.userId}> can no longer use AI features after ${r.strikes} safety strikes in an hour. \`/ai unblock\` lifts it.`);
      if (r.paused) await alertMods(db, PAUSE_ALERT);
    }
    await alertMods(db, `🛡️ A /do by <@${scene.userId}> ${at} ${outcome}: ${what}.`);
  };
  /** The narration was flagged: counted for the server, as with any narration; mods told unless it was only violence. */
  const narrationFlag = async (what: string, v?: SafetyVerdict) => {
    const { paused } = recordFlag(db, now);
    if (!v || !onlyGore(v)) await alertMods(db, `🛡️ The narration of a /do by <@${scene.userId}> ${at} ${what}. A plain line was posted instead.`);
    if (paused) await alertMods(db, PAUSE_ALERT);
  };

  // 1. What the player typed. Gore-only text goes on (see onlyGore); nothing else flagged does.
  const input = await screenPlayerText(db, d.text, d.classifiers);
  const goreOnly = !input.ok && input.flagged && onlyGore(input);
  if (goreOnly) log.input = { ...reasonsOf(input), passedAsGore: true };
  if (!input.ok && !goreOnly) {
    log.input = reasonsOf(input);
    if (input.flagged) {
      await playerFlag(`their words failed the safety check (${categories(input)})`, input);
      return finish('input-blocked', TEMPLATES.blocked, null, 'blocked');
    }
    const unavailable = input.reasons.includes('classifier unavailable');
    return finish(unavailable ? 'unavailable' : 'input-blocked', unavailable ? TEMPLATES.unavailable : TEMPLATES.failed, null, 'blocked');
  }

  // 2. The interpreter picks one tool.
  if (!d.interpreter.withTools) return finish('unavailable', TEMPLATES.unavailable, null, 'private');
  const prompt = interpreterPrompt(sceneText(scene), input.text);
  const reply = await d.interpreter.withTools(prompt.system, prompt.user, doTools(scene), 'auto');
  const call = reply.calls[0];
  if (call) log.call = { name: call.name, args: call.raw.slice(0, 500) };
  if (reply.moderated) {
    await playerFlag("the model provider's moderation blocked it");
    return finish('interpreter-moderated', TEMPLATES.blocked, null, 'blocked');
  }

  // 3. Checked against the scene; the model's own words are never shown.
  let action = parseDoCall(call, scene);
  log.action = describe(action);
  if (action.kind === 'invalid') {
    const clarify = call?.name === 'clarify';
    return finish(clarify ? 'ask' : 'no-action', clarify ? TEMPLATES.ask : TEMPLATES.failed, null, 'private');
  }
  if (action.kind === 'refuse') return finish('refused', TEMPLATES.refused, null, 'private');
  if (action.kind === 'clarify') {
    const options = action.options;
    const picked = await d.ask.choice(clarifyQuestion(action.action, options), options.map(optionLabel));
    if (picked === null || !options[picked]) return finish('timed-out', TEMPLATES.timedOut, null, 'private');
    action = options[picked];
    log.picked = describe(action);
  }
  let run = action as RunnableAction;

  // 4. The "how or why" (or roleplay summary) is AI-written from player words: screen it.
  const said = run.kind === 'roleplay' ? run.summary : 'manner' in run ? run.manner : undefined;
  if (said) {
    const names = [scene.actor, scene.place, scene.planet, ...scene.present].join(' ');
    const v = await checkAiOutput(db, said, { maxChars: MANNER_MAX_CHARS, singleLine: true, facts: names }, d.classifiers);
    log.manner = { text: said, ...reasonsOf(v) };
    if (run.kind === 'roleplay') {
      // The summary is the whole action: if it's flagged there is nothing left to do.
      if (v.flagged) {
        await playerFlag(`what the character was doing failed the safety check (${categories(v)})`, v);
        return finish('manner-blocked', TEMPLATES.blocked, null, 'blocked');
      }
      if (!v.ok) return finish('silent', TEMPLATES.failed, null, 'blocked');
      run = { ...run, summary: v.text };
    } else {
      // A clean manner replaces the raw one. One that failed — flagged or just a
      // format slip — is dropped: the action still runs, narrated without it.
      if (v.flagged) {
        log.mannerDropped = true;
        await playerFlag(`what the character was doing failed the safety check (${categories(v)})`, v, 'ran without its "how or why"');
      }
      run = { ...run, manner: v.ok ? v.text : undefined } as RunnableAction;
    }
  }

  // 5. Costs and risks are confirmed privately.
  if (run.kind === 'drop') {
    const yes = await d.ask.yesNo(confirmDrop(run.quantity, run.item.name));
    if (yes !== true) return finish(yes === null ? 'timed-out' : 'declined', yes === null ? TEMPLATES.timedOut : TEMPLATES.declined, null, 'private');
  }
  if (run.kind === 'move' && run.method === 'vehicle' && run.reachable) {
    const fare = d.vehicleFare(run.placeId);
    const yes = await d.ask.yesNo(fare === null ? TEMPLATES.noVehicle(run.place) : confirmVehicle(run.place, fare));
    if (yes !== true) return finish(yes === null ? 'timed-out' : 'declined', yes === null ? TEMPLATES.timedOut : TEMPLATES.declined, null, 'private');
    if (fare === null) run = { ...run, method: 'walk' };
  }

  // 6. The game decides — but not somewhere else: a question may have waited
  // while the player moved on (/move doesn't wait for /do), and the narration
  // would name the old place in the old channel.
  const now2 = getPlayer(db, scene.userId);
  if (now2?.state !== 'active' || now2.current_location_id !== scene.locationId) return finish('moved', TEMPLATES.moved, null, 'private');
  const outcome = await d.execute(run);
  log.ok = outcome.ok;
  if (!outcome.narration) return finish('done', outcome.privateReply, null, 'private');

  // 7. Narration from the facts, through the output pass; else the plain line.
  const facts = outcome.narration;
  const withSubtext = (line: string) => (outcome.subtext ? `${line}\n-# ${outcome.subtext}` : line);
  const fallback = (reasons: string[]) => {
    log.narration = { reasons, ...(log.narration as object) };
    const line = outcome.fallbackLine ? withSubtext(outcome.fallbackLine) : null;
    return finish(line ? 'fallback' : 'silent', outcome.privateReply, line, line ? 'replaced' : 'blocked');
  };
  // A blocked name never goes to a model — and, unlike narrate()'s static line,
  // isn't posted either: a /do's public line is optional.
  if (facts.keep.some((k) => profileTextProblem(db, k))) {
    log.narration = { reasons: ['a name is on the blocklist'] };
    return finish('silent', outcome.privateReply, null, 'blocked');
  }
  const manner = 'manner' in run ? run.manner : undefined;
  const np = narratorPrompt(d.voice, scene, facts, manner);
  const res = d.narrator.detailed
    ? await d.narrator.detailed(np.system, np.user)
    : { text: await d.narrator(np.system, np.user), moderated: false };
  if (res.moderated) {
    await narrationFlag("was blocked by the model provider's moderation");
    return fallback(['provider moderation']);
  }
  if (!res.text) return fallback(['no narration']);
  output = res.text;
  const lower = res.text.toLowerCase();
  const missing = facts.keep.find((k) => !lower.includes(k.toLowerCase()));
  if (missing) return fallback([`left out "${missing}"`]);
  const v = await checkAiOutput(
    db,
    res.text,
    { maxChars: DO_NARRATION_MAX_CHARS, singleLine: true, facts: [...facts.keep, ...facts.facts, scene.place, scene.planet].join(' ') },
    d.classifiers,
  );
  if (!v.ok) {
    log.narration = reasonsOf(v);
    if (v.flagged) await narrationFlag(`failed the safety check (${categories(v)})`, v);
    return fallback(v.reasons);
  }
  output = v.text;
  log.narration = reasonsOf(v);
  return finish('narrated', outcome.privateReply, withSubtext(v.text), 'posted');
}
