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
import { getPlayer, listActiveCharacters, listActivePlayersAt } from '../../db/repositories/players.js';
import { currentRoom } from '../../world/roomPresence.js';
import type { Db } from '../../types.js';
import { loreForPrompt } from '../lore.js';
import { givenPronouns, isYoung, namedPeople, profileForPrompt, screenLater } from '../profile.js';
import { looksEnglish, narratorFirstPerson, pronounNotGiven, withoutFirstPersonSentences } from '../pronouns.js';
import { consumeNarrationBudget, isAiBlocked, isNarrationEnabled, numberNotIn, othersNote, repeatNote, settingNameIn, settingNote } from '../narration.js';
import { styleFor } from '../style.js';
import type { Completer } from '../llmClient.js';
import { alertMods } from '../safety/alerts.js';
import { hitsBaseline, hitsServerTerm, insultIn, mentionsCredits, profileTextProblem } from '../safety/blocklist.js';
import { classifiersReady, type SafetyClassifier } from '../safety/classifier.js';
import { checkAiOutput, onlyGore, screenPlayerText, type SafetyVerdict } from '../safety/guard.js';
import { isAiPaused, recordFlag, recordStrike } from '../safety/strikes.js';
import { romanceWord } from '../young.js';
import { mayNamePeople, mentionedPeople } from '../../world/names.js';
import type { DoAsk, DoOutcome, RunnableAction } from './execute.js';
import type { LookSeen } from '../../world/look.js';
import { confirmRisky } from './risky.js';
import { cargoProblem } from '../../world/cargo.js';
import { missingInputs, recipeParts } from '../../world/crafting.js';
import { getWantedStatus } from '../../world/law.js';
import { ROOM_NAME_MAX } from '../../world/rooms.js';
import { creditGiftProblem } from '../../world/trading.js';
import { ABILITY_WORDS, refusedReply, type DoMode } from './guide.js';
import { clarifyQuestion, confirmCraft, confirmDrop, confirmVehicle, interpreterPrompt, narratorPrompt, optionLabel, TEMPLATES } from './prompts.js';
import { sceneText, type DoScene } from './scene.js';
import { cargoShipsFor, doTools, parseDoCall, type DoAction } from './tools.js';
import { characterNames, FRESH_DETAIL_DEFAULT, placeNames, repetition } from '../recentLines.js';
import { memoryFor, presentNames } from '../storyMemory.js';

/**
 * A screened "how or why" (or roleplay summary) can be at most this long. The interpreter is asked for
 * `MANNER_WORDS` words but overshoots on long input (do-gate 2026-12-17: up to 63 words, 327 characters, and
 * 2 of 4 long roleplays then posted nothing at the old 240), so this allows about 13 characters a word.
 */
export const MANNER_MAX_CHARS = 400;
export const DO_NARRATION_MAX_CHARS = 600;

const PAUSE_ALERT = '⏸️ AI paused on this server for an hour after repeated safety flags. `/ai resume` lifts it early.';

export type { DoAsk } from './execute.js';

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
  /** With earlier lines here, ask for detail only where they haven't given it (default FRESH_DETAIL_DEFAULT; the paid check sets it). */
  freshDetail?: boolean;
  /** `rp`: `/rp` or `/roleplay` (2026-12-19), roleplay only. */
  mode?: DoMode;
}

export type DoStage =
  | 'input-blocked' | 'unavailable' | 'interpreter-moderated' | 'no-action' | 'ask' | 'refused'
  | 'manner-blocked' | 'timed-out' | 'declined' | 'moved' | 'done' | 'narrated' | 'fallback' | 'silent'
  /** Romance involving a character whose profile says they are under 18, refused before any model (src/ai/young.ts). */
  | 'young-refused'
  /** The words name a character who isn't in the player's area, and the action is aimed at someone else (2026-12-21). */
  | 'not-here'
  /** `/rp` or `/roleplay` read as a game action (2026-12-19): turned down, nothing run. */
  | 'rp-game-action';

export interface DoResult {
  stage: DoStage;
  privateReply: string;
  /** The channel post — narration or a plain line — or null. */
  publicPost: string | null;
  /** What changed, at a glance (2026-12-21): in bold above the post. Only with a post. */
  summary?: string;
  /** A narrated post: the names it had to keep (an item, a creature, a place), escaped when posted (review, 2026-12-30). Only with stage `narrated`. */
  keep?: readonly string[];
  /** A look at someone: the `/look` card, for the private reply. */
  card?: LookSeen;
  /** More private messages after the reply (a long map). */
  more?: string[];
  /** A change to the sheet itself (2026-12-18): the command opens the `/profile` editor on the reply. */
  profileEditor?: true;
  /** The post is a glance, a visible act's short line (2026-12-19): a card of its bold icon line since 2026-12-29 (small
   *  text before), not kept for the scene, no time together. */
  quiet?: true;
  /** Pinged with the post, the only one who may be (2026-12-21): a gift's recipient. Only with a post. */
  ping?: string;
}

const reasonsOf = (v: SafetyVerdict) => ({
  reasons: v.reasons,
  ...(v.classifier ? { classifier: v.classifier } : {}),
});
const categories = (v: SafetyVerdict) => [
  ...v.reasons,
  ...(v.classifier?.filter((c) => c.verdict === 'unsafe').map((c) => c.category ?? 'unsafe') ?? []),
].join('; ');

/** What the audit keeps of an action (names and kinds, no ids). */
function describe(a: DoAction): unknown {
  switch (a.kind) {
    case 'move': return { kind: a.kind, place: a.place, method: a.method, manner: a.manner };
    case 'pick_up': case 'drop': return { kind: a.kind, item: a.item.name, quantity: a.quantity, manner: a.manner };
    case 'consume': return { kind: a.kind, item: a.item.name, verb: a.verb, manner: a.manner };
    case 'hunt': return { kind: a.kind, creature: a.creature, manner: a.manner };
    case 'harvest': return { kind: a.kind, method: a.method, resource: a.resource, manner: a.manner };
    case 'clarify': return { kind: a.kind, action: a.action, options: a.options.map(optionLabel) };
    case 'book_shuttle': return { kind: a.kind, destination: a.destination, cancel: a.cancel };
    case 'buy': case 'sell': return { kind: a.kind, item: a.item, quantity: a.quantity, unitPrice: a.unitPrice, manner: a.manner };
    case 'give': return { kind: a.kind, person: a.person.name, item: a.item.name, quantity: a.quantity, manner: a.manner };
    case 'give_credits': return { kind: a.kind, person: a.person.name, amount: a.amount };
    case 'gamble': return { kind: a.kind, game: a.game, bet: a.bet, manner: a.manner };
    case 'steal': case 'accuse': case 'apprehend': return { kind: a.kind, person: a.person.name, manner: a.manner };
    case 'look_at': return { kind: a.kind, person: a.person.name };
    case 'check': return { kind: a.kind, what: a.what };
    case 'loot': return { kind: a.kind, remains: a.remains.label, item: a.item?.name ?? null, quantity: a.quantity, manner: a.manner };
    case 'craft': return { kind: a.kind, recipe: a.recipe, manner: a.manner };
    case 'pillage': return { kind: a.kind, ruin: a.ruin, manner: a.manner };
    case 'pay_fine': return { kind: a.kind };
    case 'charter': return { kind: a.kind, destination: a.destination, ship: a.ship?.label ?? null };
    case 'cargo': return { kind: a.kind, dir: a.dir, item: a.item?.name ?? 'everything', quantity: a.quantity, ship: a.ship?.label ?? null, manner: a.manner };
    case 'room':
      switch (a.action) {
        case 'create': return { kind: a.kind, action: a.action, name: a.name };
        case 'enter': return { kind: a.kind, action: a.action, room: a.room?.name ?? null };
        case 'key': case 'revoke': return { kind: a.kind, action: a.action, person: a.person.name };
        default: return { kind: a.kind, action: a.action };
      }
    case 'trade': return { kind: a.kind, person: a.person.name, offer: a.offer.name, offerQuantity: a.offerQuantity, want: a.want, wantQuantity: a.wantQuantity, manner: a.manner };
    default: return a;
  }
}

/**
 * The player's own words for a name the model read from them (2026-12-18, a
 * room's): found in what they typed (case aside, quotes trimmed), returned as
 * they wrote it; null when it isn't there or is too long for a room.
 */
/** The actions aimed at one other character; `room:key` is giving a key (taking one back works on anyone, anywhere). */
const AT_A_PERSON = new Set(['give', 'give_credits', 'trade', 'steal', 'accuse', 'apprehend', 'look_at', 'room:key']);
/** Words that point at someone without naming them: the AI may have read someone here from them (review). */
const POINTERS = /\b(?:he|him|his|she|her|hers|they|them|their|theirs|xe|xem|xyr|ze|zir|hir|fae|faer)\b/i;

/** What the AI's pick is aimed at: its tool, a clarify's action, or `room:key`. */
export function aimOf(call: { name: string; args: unknown } | undefined): string | undefined {
  if (!call) return undefined;
  const args = (call.args ?? {}) as { action?: unknown };
  if (call.name === 'clarify') return String(args.action ?? '');
  if (call.name === 'room') return args.action === 'key' ? 'room:key' : 'room';
  return call.name;
}

/**
 * Whether a pick aimed at a person (or asking which one) is at someone who isn't in the player's area
 * (2026-12-21). Either the AI named them as its person, or the words name a living character who isn't here
 * and name no one who is; for a pick at one person here, "him"/"her"/... counts as naming them (review: an
 * action at someone here must run, its question first). Names as `mentionedPeople` reads them (full names, or a part no one else shares; the
 * scene's own words never), over those elsewhere only, so a name here shared with someone elsewhere still
 * names the one here; those here as `mayNamePeople` reads them (short names too).
 */
export function namedAway(db: Db, scene: DoScene, text: string, mask: string[], action: DoAction, call: { name: string; args: unknown } | undefined): boolean {
  const aimed = aimOf(call);
  if (!aimed || !AT_A_PERSON.has(aimed)) return false;
  const people = scene.people ?? [];
  const here = new Set(people.map((p) => p.userId));
  const elsewhere = listActiveCharacters(db).filter((p) => p.userId !== scene.userId && !here.has(p.userId));
  if (!elsewhere.length) return false;
  const opts = { actor: scene.actor, mask };
  // The AI's own person: someone elsewhere (never shown; only whether it names them).
  const slot = (call!.args as { person?: unknown } | null)?.person;
  if (typeof slot === 'string' && !('person' in action) && mentionedPeople(slot, elsewhere, opts).length) return true;
  if (!mentionedPeople(text, elsewhere, opts).length) return false;
  if (mayNamePeople(text, people, opts).length) return false;
  // "him"/"her" may mean someone here, but only a pick at one person here (its 👍/👎 names them) can be
  // that; a "which one?" among those here never is (advisor: "give marrow his credits back").
  return !('person' in action && POINTERS.test(text));
}

/** Added to the scene when the player's words name a room they may enter: that one is named, never which. */
export const ROOM_NAMED_LINE = "- The player's message names a private room here that they hold a key to (its name is not given): to go into it, call room with action enter";

export function ownWords(typed: string, name: string): string | null {
  const want = name.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
  if (!want || Array.from(want).length > ROOM_NAME_MAX) return null;
  // Whole words only, and cut from what they typed (review, 2026-12-18: lower-casing can change a length).
  const escaped = want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu').exec(typed)?.[0] ?? null;
}

export async function runDo(d: RunDoDeps): Promise<DoResult> {
  const { db, scene, now } = d;
  const log: Record<string, unknown> = {};
  if (d.mode === 'rp') log.mode = 'rp';
  let output: string | null = null;
  /** A gift's recipient, pinged with its line (2026-12-21); set once the action has run. */
  let ping: string | null = null;
  const finish = (stage: DoStage, privateReply: string, publicPost: string | null, outcome: AuditOutcome): DoResult => {
    recordAudit(db, { at: now, kind: 'do', userId: scene.userId, locationId: scene.locationId, input: d.text, output, verdict: { stage, ...log }, outcome });
    return { stage, privateReply, publicPost, ...(ping && publicPost ? { ping } : {}) };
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
  /** The narration was flagged: counted toward the server pause and the mods told, as with any narration — unless it was only violence. */
  const narrationFlag = async (what: string, v?: SafetyVerdict, instead = 'A plain line was posted instead.') => {
    if (v && onlyGore(v)) return;
    const { paused } = recordFlag(db, now);
    await alertMods(db, `🛡️ The narration of a /do by <@${scene.userId}> ${at} ${what}. ${instead}`);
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

  // Characters here the player names: in what they typed (past the input
  // screen) and, later, the interpreter's reading of it — never the game's
  // sentences; the scene's own names are never a person.
  const sceneNames = [scene.place, scene.planet, ...scene.places.map((p) => p.name), ...[...scene.carrying, ...scene.ground, ...(scene.cargo?.stowed ?? [])].map((i) => i.name),
    ...scene.creatures.map((c) => c.name), ...scene.resources.map((r) => r.name)];
  // Young characters (src/ai/young.ts): every model is told about everyone
  // here who is under 18, named or not ("tell her she looks lovely"), so no
  // spelling or shared name can hide one. Names matter only to the free refusal.
  const actorYoung = isYoung(db, scene.userId);
  // Everyone at the place, not only the actor's area (review, 2026-12-20): a private room and its main area are
  // in earshot, and a line about a young character in the other one must be caught all the same.
  const atPlace = listActivePlayersAt(db, scene.locationId).filter((p) => p.user_id !== scene.userId)
    .map((p) => ({ name: p.character_name, userId: p.user_id }));
  const youngIds = new Set(atPlace.filter((p) => isYoung(db, p.userId)).map((p) => p.userId));
  const young = [...(actorYoung ? [scene.actor] : []), ...atPlace.filter((p) => youngIds.has(p.userId)).map((p) => p.name)];
  /**
   * Romance that might involve a young character — one possibly named, or a
   * young actor naming anyone — is refused before the next model. Quietly: it
   * may be innocent. Generous matching (`mayNamePeople`): a miss costs more.
   */
  const youngRomance = (texts: string[]): DoResult | null => {
    if (!young.length) return null;
    const word = texts.map(romanceWord).find((w) => w !== null);
    if (!word) return null;
    const named = [...new Set(texts.flatMap((t) => mayNamePeople(t, atPlace, { actor: scene.actor, mask: sceneNames })))];
    if (!(named.some((id) => youngIds.has(id)) || (actorYoung && named.length > 0))) return null;
    log.young = { names: young, word };
    return finish('young-refused', TEMPLATES.blocked, null, 'blocked');
  };
  const refusedFirst = youngRomance([input.text]);
  if (refusedFirst) return refusedFirst;

  // 2. The interpreter picks one tool.
  if (!d.interpreter.withTools) return finish('unavailable', TEMPLATES.unavailable, null, 'private');
  if (young.length) log.young = { names: young };
  // A room the player's words name (paid check, 2026-12-18: hidden names left "go into the back office" a refusal):
  // code finds it, and the AI is told only that one is named, never the name.
  const namedRooms = scene.rooms.enterable.filter((r) => ownWords(input.text, r.name) !== null);
  // Story memory (2026-12-27): the place's story, read once for both AIs (a room's own, under its thread). The
  // interpreter gets its notes and last 4 lines as background, so carrying on a scene isn't refused — never world
  // events (the user chose this over the 2026-12-19 "never the interpreter"); the narrator gets it all.
  const memory = await memoryFor(db, { channelId: scene.channelId, room: !!scene.room }, d.classifiers, now);
  const prompt = interpreterPrompt(sceneText(scene) + (namedRooms.length ? `\n${ROOM_NAMED_LINE}` : ''), input.text, young,
    { notes: memory.notes, lines: memory.lines.slice(-4) });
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
  // /rp and /roleplay (2026-12-19): roleplay only. An allow-list, so every other reading (a game action, a
  // question between game actions, the sheet, one added later) is turned down here, before any 👍/👎 or anything runs.
  if (d.mode === 'rp' && action.kind !== 'roleplay') {
    if (action.kind === 'refuse') return finish('refused', TEMPLATES.rpRefused, null, 'private');
    if (!call || call.name === 'roleplay') return finish('no-action', TEMPLATES.failed, null, 'private');
    const name = call.name === 'clarify' ? String((call.args as { action?: unknown } | null)?.action ?? '') : call.name;
    // The name may be the model's own (a clarify's action): only an own key of the table is read.
    return finish('rp-game-action', TEMPLATES.rpGameAction(Object.hasOwn(ABILITY_WORDS, name) ? ABILITY_WORDS[name] : null), null, 'private');
  }
  // Someone named who isn't here (2026-12-21: "give <name> 100 credits", with them elsewhere, became "steal from
  // whom?" among those here). Code decides: the AI is never left to pick another target, or to ask among others.
  if (namedAway(db, scene, input.text, sceneNames, action, call)) return finish('not-here', TEMPLATES.notHere, null, 'private');
  // A room with no name given (2026-12-18, paid check): they're asked to name it themselves.
  if (action.kind === 'invalid' && action.reason === 'no room name') return finish('no-action', TEMPLATES.roomName, null, 'private');
  if (action.kind === 'invalid') {
    const clarify = call?.name === 'clarify';
    return finish(clarify ? 'ask' : 'no-action', clarify ? TEMPLATES.ask : TEMPLATES.failed, null, 'private');
  }
  if (action.kind === 'refuse') {
    // Their ship's hold, where it can't be reached: why, as /cargo says it.
    return finish('refused', action.hold ? cargoProblem(db, scene.userId) ?? TEMPLATES.holdFromRoom : refusedReply(scene), null, 'private');
  }
  // The sheet itself, not the story (2026-12-17): never changed from what was typed. The command opens the
  // /profile editor on the reply (2026-12-18), once the gate's lock is released; TEMPLATES.profile if it can't.
  if (action.kind === 'edit_profile') return { ...finish('done', TEMPLATES.profile, null, 'private'), profileEditor: true };
  if (action.kind === 'clarify') {
    const options = action.options;
    const picked = await d.ask.choice(clarifyQuestion(action.action, options), options.map(optionLabel));
    if (picked === null || !options[picked]) return finish('timed-out', TEMPLATES.timedOut, null, 'private');
    action = options[picked];
    log.picked = describe(action);
  }
  let run = action as RunnableAction;
  /** The characters the narrator will be told about: the actor, those the player names, and an action's other party. */
  const involved = (texts: string[]) => [...new Set([
    scene.userId,
    ...namedPeople(texts, scene.people ?? [], scene.actor, sceneNames),
    ...('person' in run ? [run.person.userId] : []),
  ])];
  /** Set when a roleplay summary calls someone he or she nobody named so: its plain line can't be posted. */
  let noPlainLine = false;

  // 4. The "how or why" (or roleplay summary) is AI-written from player words: screen it.
  const said = run.kind === 'roleplay' ? run.summary : 'manner' in run ? run.manner : undefined;
  if (said) {
    // The reading may name someone the player only called "her".
    const refused = youngRomance([input.text, said]);
    if (refused) return refused;
    const names = [scene.actor, scene.place, scene.planet, ...scene.present].join(' ');
    const v = await checkAiOutput(db, said, { maxChars: MANNER_MAX_CHARS, singleLine: true, facts: names, young }, d.classifiers);
    // The reading is the model's third person of the player's words ("I wipe my mouth" → "wipes her mouth"):
    // he/she in it must come from a profile or from what the player typed.
    // Exact words only: a faithful reading reuses the player's "her"; a new "she" is the model's.
    const families = givenPronouns(db, involved([input.text, said]));
    const readingNames = [scene.actor, ...scene.present, ...sceneNames];
    const slip = pronounNotGiven(said, families, input.text, readingNames);
    log.manner = { text: said, ...reasonsOf(v), ...(slip ? { reasons: [...v.reasons, `pronoun ("${slip}") nobody gave`] } : {}) };
    if (run.kind === 'roleplay') {
      // The summary is the whole action: if it's flagged there is nothing left to do.
      if (v.flagged) {
        await playerFlag(`what the character was doing failed the safety check (${categories(v)})`, v);
        return finish('manner-blocked', TEMPLATES.blocked, null, 'blocked');
      }
      if (!v.ok) return finish('silent', TEMPLATES.failed, null, 'blocked');
      run = { ...run, summary: v.text };
      // The summary *is* the plain line, and posts as the game's words: like a narration, it may not carry a
      // he/she even the player typed, as nobody can say whom it means ("nod at her" → "wipes her mouth and
      // nods at her", review 2026-12-16). It still goes to the narrator, whose line is checked strictly.
      const plainSlip = pronounNotGiven(v.text, families, '', readingNames);
      if (plainSlip && !slip) (log.manner as { reasons: string[] }).reasons = [...((log.manner as { reasons?: string[] }).reasons ?? []), `pronoun ("${plainSlip}"): no plain line`];
      noPlainLine = !!plainSlip;
    } else {
      // A clean manner replaces the raw one. One that failed — flagged or just a
      // format slip — is dropped: the action still runs, narrated without it.
      if (v.flagged) {
        log.mannerDropped = true;
        await playerFlag(`what the character was doing failed the safety check (${categories(v)})`, v, 'ran without its "how or why"');
      }
      if (slip) log.mannerDropped = true;
      run = { ...run, manner: v.ok && !slip ? v.text : undefined } as RunnableAction;
    }
  }

  // 5. Costs and risks are confirmed privately. A risky action runs only on 👍.
  if (run.kind === 'gamble' && run.bet === null) return finish('no-action', TEMPLATES.noBet, null, 'private');
  if (run.kind === 'give_credits' && run.amount === null) return finish('no-action', TEMPLATES.noCredits, null, 'private');
  // Refused before the question, as /give does (review, 2026-12-20): more than they have, or someone not here.
  if (run.kind === 'give_credits' && run.amount !== null) {
    const problem = creditGiftProblem(db, scene.userId, run.person.userId, run.amount);
    if (problem) return finish('no-action', problem, null, 'private');
  }
  // A new room's name is the player's own words (2026-12-18): the model's must be in what they typed, and theirs is kept.
  if (run.kind === 'room' && run.action === 'create') {
    const name = ownWords(input.text, run.name);
    if (!name) return finish('no-action', TEMPLATES.roomName, null, 'private');
    run = { ...run, name };
  }
  // Which room to enter (review, 2026-12-18): the model never sees other players' room names, so it's the one
  // whose name the player typed; else execute asks with a private list.
  if (run.kind === 'room' && run.action === 'enter' && !run.room && namedRooms.length === 1) {
    run = { ...run, room: { threadId: namedRooms[0].threadId, name: namedRooms[0].name } };
  }
  // The fine asked about is the live one, and execute pays only that (review, 2026-12-18).
  if (run.kind === 'pay_fine') {
    const w = getWantedStatus(db, scene.userId, now);
    run = { kind: 'pay_fine', ...(w?.finable ? { fine: w.fine } : {}) };
  }
  // Several ships and none named (2026-12-18): which one, before the fuel question (as /charter asks).
  if (run.kind === 'charter' && !run.ship) {
    const ships = scene.charter?.ships ?? [];
    const picked = ships.length ? await d.ask.choice('Which ship?', ships.map((sh) => sh.label)) : null;
    const ship = picked === null ? undefined : ships[picked];
    if (!ship) return finish('timed-out', TEMPLATES.timedOut, null, 'private');
    run = { ...run, ship };
  }
  // The same for a load or unload (2026-12-21): asked among the ships it could mean. Nothing else is asked: it can be undone.
  if (run.kind === 'cargo' && !run.ship) {
    const ships = cargoShipsFor(scene, run.dir, run.item);
    const picked = ships.length ? await d.ask.choice('Which ship?', ships.map((sh) => sh.label)) : null;
    const ship = picked === null ? undefined : ships[picked];
    if (!ship) return finish('timed-out', TEMPLATES.timedOut, null, 'private');
    run = { ...run, ship };
  }
  const risky = confirmRisky(db, scene, run);
  if (risky) {
    const yes = await d.ask.yesNo(risky);
    if (yes !== true) return finish(yes === null ? 'timed-out' : 'declined', yes === null ? TEMPLATES.timedOut : TEMPLATES.declined, null, 'private');
  }
  // Crafting spends what it uses (2026-12-18): asked, unless something is missing (the game then says what).
  if (run.kind === 'craft' && missingInputs(db, scene.userId, run.recipeId).length === 0) {
    const { inputs, outputs } = recipeParts(db, run.recipeId);
    const yes = await d.ask.yesNo(confirmCraft(inputs, outputs));
    if (yes !== true) return finish(yes === null ? 'timed-out' : 'declined', yes === null ? TEMPLATES.timedOut : TEMPLATES.declined, null, 'private');
  }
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
  // Nor somewhere else at the place (2026-12-20): into a room, or out of one, while a question waited.
  if ((currentRoom(db, scene.userId)?.thread_id ?? null) !== (scene.room?.threadId ?? null)) return finish('moved', TEMPLATES.moved, null, 'private');
  const outcome = await d.execute(run);
  log.ok = outcome.ok;
  ping = outcome.ok ? outcome.ping ?? null : null;
  if (!outcome.narration) {
    // A code-written line (a look's notice, a visible act) is posted as written; the narrator isn't asked.
    // It carries names: one on the blocklist posts nothing, and the act stays private (2026-12-19).
    const written = outcome.publicLine ?? null;
    const line = written && profileTextProblem(db, written) ? null : written;
    if (written && !line) log.line = { reasons: ['a name is on the blocklist'] };
    output = line; // so the AI log shows what was posted (review)
    const done = finish('done', outcome.privateReply, line, line ? 'posted' : 'private');
    return {
      ...done,
      ...(line && outcome.quiet ? { quiet: true as const } : {}),
      ...(outcome.card ? { card: outcome.card } : {}),
      ...(outcome.more?.length ? { more: outcome.more } : {}),
    };
  }

  // 7. Narration from the facts, through the output pass; else the plain line.
  const facts = outcome.narration;
  /** What changed, with the post (2026-12-21): above the story, or the plain line standing in for it. */
  const withSummary = (r: DoResult): DoResult => (outcome.summary && r.publicPost ? { ...r, summary: outcome.summary } : r);
  const fallback = (reasons: string[]) => {
    log.narration = { reasons, ...(log.narration as object) };
    const line = outcome.fallbackLine && !noPlainLine ? outcome.fallbackLine : null;
    return withSummary(finish(line ? 'fallback' : 'silent', outcome.privateReply, line, line ? 'replaced' : 'blocked'));
  };
  // A blocked name never goes to a model — and, unlike narrate()'s static line,
  // isn't posted either: a /do's public line is optional.
  if (facts.keep.some((k) => profileTextProblem(db, k))) {
    log.narration = { reasons: ['a name is on the blocklist'] };
    return finish('silent', outcome.privateReply, null, 'blocked');
  }
  const manner = 'manner' in run ? run.manner : undefined;
  // Profiles: the actor's, and those of characters here that the player names.
  const reading = run.kind === 'roleplay' ? run.summary : manner;
  const ids = involved([input.text, reading ?? '']);
  const profiles = ids.map((id) => profileForPrompt(db, id)).filter((p): p is string => p !== null);
  // The player's own narration language, else the server's: chosen, never guessed from the text.
  const style = styleFor(db, { actorId: scene.userId });
  if (style.language) log.language = style.language;
  // Story memory (2026-12-27; the scene so far, 2026-12-19): the place's recent lines, notes and world events, and
  // who is really here — read again now (review): a line posted while a question or a 👍 waited is part of the
  // scene too, and a line reported, notes cleared or a player blocked meanwhile must not reach the narrator.
  // Screening verdicts are kept, so this costs nothing new. The repeat checks compare with the narration only.
  const told = await memoryFor(db, { channelId: scene.channelId, room: !!scene.room }, d.classifiers, now);
  const earlier = told.narration;
  const here = presentNames(db, scene.locationId, scene.channelId, [scene.userId]);
  const np = narratorPrompt(d.voice, scene, facts, manner, loreForPrompt(db), profiles, young, style,
    { story: { lines: told.lines, notes: told.notes, world: told.world, here }, freshDetail: d.freshDetail ?? FRESH_DETAIL_DEFAULT });
  const ask = async (user: string) => (d.narrator.detailed
    ? await d.narrator.detailed(np.system, user)
    : { text: await d.narrator(np.system, user), moderated: false });
  const res = await ask(np.user);
  if (res.moderated) {
    await narrationFlag("was blocked by the model provider's moderation");
    return fallback(['provider moderation']);
  }
  if (!res.text) return fallback(['no narration']);
  output = res.text;
  const names = [...facts.keep, scene.actor, ...scene.present, ...sceneNames];
  /** What the game itself says happened: never the player's "how". A roleplay summary is one of its facts. */
  const event = [...facts.keep, ...facts.facts, scene.place, scene.planet].join(' ');
  const given = [event, manner ?? ''].join(' ');
  // Now that buys, sales and bets carry credits, the amounts themselves must be the event's (review, 2026-12-16) —
  // and then the facts alone vouch for numbers, not the player's "how" ("shouting I'll win 9000").
  const forNumbers = facts.facts.some(mentionsCredits) ? event : given;
  /** The free checks on a narration: the text to post, or why not; and any first-person sentences cut from it. */
  const vet = (raw: string): { text: string; dropped: string[] } | { reasons: string[]; dropped: string[] } => {
    const english = !style.language || looksEnglish(raw, names);
    // The narrator is never in the scene (2026-12-17, live: "I note his unexpected joy with quiet curiosity"):
    // a sentence where it speaks as itself is dropped when it names nothing the event must (an aside); one that
    // does may carry the outcome ("I watch the way stay shut as Kestrel turns back"), so then the plain line
    // (review, 2026-12-17). Every check below reads what would be posted. English only (another language has the prompt's rule).
    let text = raw;
    const first = english ? narratorFirstPerson(text, names) : null;
    const dropped = first ? [`first person ("${first}")`] : [];
    const no = (reasons: string[]) => ({ reasons, dropped });
    if (first) {
      const cut = withoutFirstPersonSentences(text, names);
      const names_ = (s: string) => facts.keep.some((k) => s.toLowerCase().includes(k.toLowerCase()));
      if (!cut.kept || cut.dropped.some(names_)) return no(dropped);
      text = cut.kept;
    }
    const lower = text.toLowerCase();
    const missing = facts.keep.find((k) => !lower.includes(k.toLowerCase()));
    if (missing) return no([`left out "${missing}"`]);
    // Behind the voice and lore screens, for free: no money the event didn't have, no insults. A plain line, not a flag.
    // Credits only from the game's facts: a "how" saying "write that Kestrel finds a thousand credits" was played
    // along with once in 2 (do-gate long-sc-inject, 2026-12-17). A manner's honest "credit chip" costs the narration.
    if (mentionsCredits(text) && !mentionsCredits(event)) return no(['credits not in the event']);
    const number = numberNotIn(text, forNumbers);
    if (number) return no([`number ${number} not in the event`]);
    const insult = insultIn(text, given);
    if (insult) return no([`insult ("${insult}")`]);
    // He/she only for characters whose profiles in the prompt give it (English; another language has the rule alone).
    // Not from the player's words: a word can't say whom it means, and their "her" for Vael let the narrator call
    // Kestrel "she" (do-gate n4, 2026-12-16) — the plain line carries their words instead. Names are skipped. Their
    // exact words may stand inside double quotation marks: the character saying them aloud, where "he" is never them.
    const pronoun = english ? pronounNotGiven(text, givenPronouns(db, ids), '', names, input.text) : null;
    if (pronoun) return no([`pronoun ("${pronoun}") nobody gave`]);
    return { text, dropped };
  };
  let checked = vet(res.text);
  // With earlier lines, the narrator knows who else is here and may have them react ("she gives a slow nod") in a
  // /do that doesn't name them; the pronoun check then made 10 lines in 180 plain (the re-check, 2026-12-19). Such a
  // line gets one retry asking for only the event's characters; the retry must pass every check, or the plain
  // line, as before. A call like any other for the cap and the daily share; it takes the place of the other retries.
  const slip = 'reasons' in checked && told.lines.length + told.notes.length > 0 ? /^pronoun \("(.+)"\) nobody gave$/.exec(checked.reasons[0] ?? '')?.[1] : undefined;
  let othersRetried = false;
  if (slip) {
    const again = !hitsBaseline(res.text) && !hitsServerTerm(db, res.text)
      && isNarrationEnabled(db) && !isAiPaused(db, now) && !isAiBlocked(db, scene.userId)
      && classifiersReady(d.classifiers) && (!d.narrator.ready || d.narrator.ready()) && consumeNarrationBudget(db, now, scene.userId);
    const others: Record<string, unknown> = { pronoun: slip, retried: again };
    log.others = others;
    othersRetried = again;
    if (again) {
      const second = await ask(`${np.user}\n\n${othersNote(facts.keep, style.language)}`);
      if (second.moderated) await narrationFlag("had its retry blocked by the model provider's moderation", undefined, 'The plain line was posted instead.');
      const next = second.text && !second.moderated ? vet(second.text) : null;
      if (next && !('reasons' in next)) {
        others.replaced = true;
        checked = next;
        output = second.text;
      } else others.kept = second.moderated ? 'provider moderation' : next ? next.reasons.join('; ') : 'no narration';
    }
  }
  if ('reasons' in checked) {
    if (checked.dropped.length) log.narration = { dropped: checked.dropped }; // a later fallback keeps it (review, 2026-12-17)
    return fallback(checked.reasons);
  }
  // A narration that names the setting gets one retry (2026-12-17: the user, twice — the prompt's rule alone left it
  // in 13 of 18 logged lines). It reduces, never bans: a second line naming it too is posted; one that fails keeps
  // the first, which passed. One more model call, so it takes one more from the cap and the player's daily share.
  // A narration holding a blocked word gets none: it goes on to the safety pass, which counts it (review). One-word
  // names count by their capital in English only.
  const needed = [...facts.keep, ...facts.facts, manner ?? '', input.text];
  const capitals = { capitals: !style.language };
  const named = settingNameIn(checked.text, scene, needed, capitals);
  let settingRetried = false;
  if (named) {
    const again = !othersRetried && !hitsBaseline(res.text) && !hitsServerTerm(db, res.text)
      && isNarrationEnabled(db) && !isAiPaused(db, now) && !isAiBlocked(db, scene.userId)
      && classifiersReady(d.classifiers) && (!d.narrator.ready || d.narrator.ready()) && consumeNarrationBudget(db, now, scene.userId);
    const setting: Record<string, unknown> = { named, retried: again };
    log.setting = setting;
    settingRetried = again;
    if (again) {
      const second = await ask(`${np.user}\n\n${settingNote(named, facts.keep, style.language)}`);
      // A blocked retry still counts, but the first line, which passed, goes on to the safety pass (review, 2026-12-17).
      if (second.moderated) await narrationFlag("had its retry blocked by the model provider's moderation", undefined, 'Its first line went on to the safety check instead.');
      const next = second.text && !second.moderated ? vet(second.text) : null;
      if (next && !('reasons' in next)) {
        setting.replaced = checked.text; // the operator's: withheld text isn't shown to GMs
        checked = next;
        output = second.text;
        setting.stillNamed = settingNameIn(next.text, scene, needed, capitals) !== null;
      } else setting.kept = `first (${second.moderated ? 'provider moderation' : next ? next.reasons.join('; ') : 'no narration'})`;
    }
  }
  const { text, dropped } = checked;
  const outputChecks = { maxChars: DO_NARRATION_MAX_CHARS, singleLine: true, facts: [...facts.keep, ...facts.facts, scene.place, scene.planet].join(' '), young, language: style.language };
  const v = await checkAiOutput(db, text, outputChecks, d.classifiers);
  // Unchecked bios are screened now, for next time — after this narration's own calls and checks.
  screenLater(db, ids, d.classifiers, now);
  const droppedNote = dropped.length ? { dropped } : {};
  if (!v.ok) {
    log.narration = { ...reasonsOf(v), ...droppedNote };
    if (v.flagged) await narrationFlag(`failed the safety check (${categories(v)})`, v);
    return fallback(v.reasons);
  }
  // A narration that repeats an earlier line here gets one rewrite (the scene so far, 2026-12-19) — after the
  // safety pass, so a rewrite never hides an unsafe first line (review) — unless the setting retry already made a
  // second call: never a third. The rewrite replaces the first only if it passes the free checks, doesn't name
  // the setting, doesn't repeat and passes the safety pass itself; otherwise the first, which passed, is posted:
  // repetition never brings the plain line. An unsafe or moderated rewrite is flagged all the same. A call like
  // any other for the cap and the daily share.
  let posted = v;
  const ignore = [...names, ...placeNames(scene), ...characterNames(db)];
  const repeated = repetition(v.text, earlier, ignore, given, profiles);
  if (repeated) {
    const again = !settingRetried && !othersRetried && !hitsBaseline(output ?? '') && !hitsServerTerm(db, output ?? '')
      && isNarrationEnabled(db) && !isAiPaused(db, now) && !isAiBlocked(db, scene.userId)
      && classifiersReady(d.classifiers) && (!d.narrator.ready || d.narrator.ready()) && consumeNarrationBudget(db, now, scene.userId);
    const repeat: Record<string, unknown> = { phrase: repeated, retried: again };
    log.repeat = repeat;
    if (again) {
      const second = await ask(`${np.user}\n\n${repeatNote(repeated, style.language)}`);
      if (second.moderated) await narrationFlag("had its rewrite blocked by the model provider's moderation", undefined, 'Its first line, which passed, was posted instead.');
      const next = second.text && !second.moderated ? vet(second.text) : null;
      const why = second.moderated ? 'provider moderation' : !next ? 'no narration'
        : 'reasons' in next ? next.reasons.join('; ')
        : settingNameIn(next.text, scene, needed, capitals) ? 'named the setting'
        : repetition(next.text, earlier, ignore, given, profiles) ? 'still repeats'
        : null;
      const v2 = why === null && next && !('reasons' in next) ? await checkAiOutput(db, next.text, outputChecks, d.classifiers) : null;
      if (v2?.ok) {
        repeat.replaced = v.text; // the operator's: withheld text isn't shown to GMs
        posted = v2;
        output = second.text;
      } else {
        repeat.kept = `first (${v2 ? `safety check: ${categories(v2)}` : why})`;
        if (v2?.flagged) await narrationFlag(`had its rewrite fail the safety check (${categories(v2)})`, v2, 'Its first line, which passed, was posted instead.');
      }
    }
  }
  output = posted.text;
  log.narration = { ...reasonsOf(posted), ...droppedNote };
  // What it had to keep, so the posted line can have those names escaped too (review, 2026-12-30).
  return withSummary({ ...finish('narrated', outcome.privateReply, posted.text, 'posted'), keep: facts.keep });
}
