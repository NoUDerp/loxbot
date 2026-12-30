/**
 * Runs a checked `/do` action through the same game code the slash commands
 * use, and describes the result: facts for the narrator (absent when the game
 * posts its own line, or when nothing public should be said), a plain line
 * written by code for when narration is withheld, code-written subtext, and
 * the private reply. Everything is revalidated by the game functions.
 */
import { escapeMarkdown } from 'discord.js';
import { getItemDef } from '../../db/repositories/itemDefs.js';
import { getPlayer } from '../../db/repositories/players.js';
import { getLocation } from '../../db/repositories/locations.js';
import { getRoute, listStarports } from '../../db/repositories/transitRoutes.js';
import type { Db, Loot, MovementDeps, TradeItem } from '../../types.js';
import { bookSeat, cancelSeat, seatDestination, seatMessage, starportName } from '../../world/departures.js';
import { formatDeltas } from '../../discord/moodFormat.js';
import { departFor } from '../../world/depart.js';
import { cargoItems, cargoRoom, cargoShips, moveCargo } from '../../world/cargo.js';
import { beginCharter, charterCost } from '../../world/charter.js';
import { craft, recipeParts } from '../../world/crafting.js';
import { corpseContents, lootItem } from '../../world/death.js';
import { applyEncounterDeath, lootLine, resolveEncounter } from '../../world/encounters.js';
import { resolveGamble } from '../../world/gambling.js';
import { dropInstance, dropStack, holderContents, holdOf, pickUpInstance, pickUpStack, type Taken } from '../../world/inventory.js';
import { accuse, apprehend, getWantedStatus, paidFineText, payFine } from '../../world/law.js';
import { lookAt, noticedYou, noticeLine, shouldPostNotice, type LookSeen } from '../../world/look.js';
import { buy, sell, shopListing } from '../../world/market.js';
import { FULL_PACK, haulNote, startSession } from '../../world/mining.js';
import { balanceText, cargoText, inventoryText, mapParts, movedText, wantedList, weatherSummary } from '../../world/playerInfo.js';
import { consumeForMood } from '../../world/mood.js';
import { currentRoom, leaveRoomPresence, sameArea } from '../../world/roomPresence.js';
import { attemptSteal, executeTrade, giveCredits, giveOne, stealItem } from '../../world/trading.js';
import { GAME_NAME, TRADE_ANSWER_MS } from './risky.js';
import { sameItem, type DoScene, type SceneItem } from './scene.js';
import type { CheckWhat, DoAction } from './tools.js';
import { mayShowAct, visibleLine, type VisibleAct } from './visible.js';
import { plainLine } from '../../lib/plainName.js';
import { amountChoices, cantCarryRest, countedItem as counted } from '../../lib/amountChoices.js';
import { summarize } from '../../lib/changeSummary.js';
import { fitting, howManyFit, unitWeight } from '../../world/carry.js';

export interface DoOutcome {
  /** Whether the game carried the action out. */
  ok: boolean;
  /** What the narrator writes from; absent = no `/do` line is posted. */
  narration?: { facts: string[]; keep: string[] };
  /** Posted instead when the narration is withheld or fails. */
  /** The plain line, if the narrator's can't be posted: written with `plainLine`, names shown as typed. */
  fallbackLine?: string;
  /**
   * What changed, at a glance (2026-12-21, `src/lib/changeSummary.ts`): code-written, in bold above the public line;
   * it stands in for the plain line when there's no narration. Only for an action that changed the game.
   */
  summary?: string;
  /** Pinged with the public line, the only one who may be (2026-12-21): a gift's recipient. */
  ping?: string;
  /** Posted as written, with no narration (a look's notice): only for an action with no narration. */
  publicLine?: string;
  /** The public line is a visible act's (2026-12-19): posted in small text, not kept for the scene, no gain. */
  quiet?: true;
  /** A look at someone: the `/look` card, shown with the private reply. */
  card?: LookSeen;
  /** More private messages after the reply (a map too long for one). */
  more?: string[];
  /**
   * What only the player is told. Empty when the public line says it all
   * (roleplay): the private reply then goes away once that line is posted.
   */
  privateReply: string;
}

export type RunnableAction = Exclude<DoAction, { kind: 'clarify' | 'refuse' | 'invalid' | 'edit_profile' }>;

/** Private questions to the player; null = no answer in time, or stopped by `signal` (a newer /do, 2026-12-21). */
export interface DoAsk {
  choice(question: string, labels: string[], signal?: AbortSignal): Promise<number | null>;
  yesNo(question: string, signal?: AbortSignal): Promise<boolean | null>;
}

/**
 * What the commands do after the game's law functions, shared with them
 * (src/discord/lawEffects.ts), and the other player's answer to a trade.
 */
/** What a room action says to the player, and whether it was done (the AI log tells the two apart: review, 2026-12-18). */
export interface RoomResult { ok: boolean; reply: string }

export interface DoHooks {
  /** A caught theft: the public line, the wanted role and the mod feed, as /steal. */
  caughtStealing(thiefId: string, victimId: string, locationId: string): Promise<void>;
  /** An accusation: the wanted role, the public line and the mod feed, as /accuse. */
  /** `channelId`: where it's announced, the room's thread in a room (review, 2026-12-20), as /accuse posts where typed. */
  accused(accuserId: string, targetId: string, locationId: string, channelId: string): Promise<void>;
  /** An apprehension: the views, the role, the public line and the mod feed, as /apprehend. */
  apprehended(apprehenderId: string, targetId: string, res: { fromLocationId: string; respawnLocationId: string }): Promise<void>;
  /** Private rooms (2026-12-18), as /room: each returns the player's reply and whether it was done. */
  room: {
    create(userId: string, name: string): Promise<RoomResult>;
    enter(userId: string, threadId: string): Promise<RoomResult>;
    disband(userId: string): Promise<RoomResult>;
    key(userId: string, targetId: string, action: 'grant' | 'revoke'): Promise<RoomResult>;
  };
  /** A fine paid (2026-12-18): the wanted role off and the mod feed, as /payfine. */
  paidFine(userId: string, res: { paidVictim?: number; paidSink?: number }): Promise<void>;
  /** Ask another player 👍/👎 in a location channel, pinging only them. 'unavailable': the bot couldn't post or react there. */
  /** `signal` withdraws the question (a newer /do, 2026-12-21): 'timeout', and the question is deleted. */
  askOther(userId: string, locationId: string, question: string, timeoutMs: number, signal?: AbortSignal): Promise<'yes' | 'no' | 'timeout' | 'unavailable'>;
}

export interface ExecuteContext {
  movement: MovementDeps;
  now: number;
  rng: () => number;
  ask: DoAsk;
  hooks: DoHooks;
}

/** What players read: the game's own name, not the model's unique label. */
const shown = (i: SceneItem) => i.display;
const article = (name: string) => (/^[aeiou]/i.test(name) ? `an ${name}` : `a ${name}`);
/** A place-like name with "the", unless it has one. */
const the = (name: string) => (/^the\s/i.test(name) ? name : `the ${name}`);
const minutes = (ms: number) => `~${Math.max(1, Math.round(ms / 60_000))} min`;

function moveItem(ctx: ExecuteContext, userId: string, item: SceneItem, quantity: number, dir: 'pick_up' | 'drop'): Taken {
  const db = ctx.movement.db;
  if (item.ref.kind === 'instance') return dir === 'pick_up' ? pickUpInstance(db, userId, item.ref.instanceId, ctx.now) : dropInstance(db, userId, item.ref.instanceId, ctx.now);
  return dir === 'pick_up' ? pickUpStack(db, userId, item.ref.itemId, quantity) : dropStack(db, userId, item.ref.itemId, quantity);
}

const tradeItem = (i: SceneItem, quantity: number): TradeItem =>
  i.ref.kind === 'instance' ? { kind: 'instance', instanceId: i.ref.instanceId } : { kind: 'stack', itemId: i.ref.itemId, qty: quantity };
const amountOf = (i: SceneItem, quantity: number) => counted(i.ref.kind === 'instance' ? 1 : quantity, shown(i));
/** A hunt's or raid's loot, for its summary. */
const drops = (db: Db, ds: readonly Loot[]) => ds.map((d): [number, string] => [d.qty, getItemDef(db, d.itemId)?.name ?? d.itemId]);

/** What the narrator is told of a win's loot: taken, too heavy to take, or none (2026-12-21). Never what it was. */
const lootFact = (out: { drops: readonly unknown[]; left: readonly unknown[] }, taken: string, tooHeavyToTake: string, none: string) =>
  (out.drops.length ? taken : out.left.length ? tooHeavyToTake : none);

/** The place, as code describes it to the player who looked (no AI). */
export function describeScene(s: DoScene): string {
  const list = (xs: string[]) => (xs.length ? xs.join(', ') : 'nothing');
  const reachable = s.places.filter((p) => p.reachable).map((p) => p.name);
  // Which room, to the player alone (2026-12-20): they hold its key, and the AI never sees its name.
  const room = s.room ? `, in ${s.rooms.owned?.threadId === s.room.threadId ? 'your' : 'the'} room "${escapeMarkdown(s.room.name)}"` : '';
  return [
    `**${s.place}** (${s.planet})${room}`,
    `Paths: ${reachable.length ? reachable.join(', ') : 'none'}`,
    `Here: ${s.present.length ? s.present.join(', ') : 'no one else'}`,
    `On the ground: ${list(s.ground.map((i) => counted(i.quantity, i.name)))}`,
    ...(s.creatures.length ? [`Creatures: ${s.creatures.map((c) => c.name).join(', ')}`] : []),
    ...(s.resources.length ? [`Can be harvested: ${s.resources.map((r) => `${r.name} (${r.method})`).join(', ')}`] : []),
  ].join('\n');
}

const SHUTTLE_CANCEL = 'To give it up, press the button on the departures board, or say so with /do.';

/**
 * A seat on the shuttle from the starport here, through `/do` (2026-12-17):
 * the board's own booking, never a toggle (asked twice, it says the seat is
 * already yours). Private, like the board's button: nothing is posted. A
 * named starport the next shuttle isn't flying to books nothing.
 */
function shuttleSeat(scene: DoScene, want: { destId: string | null; destination: string | null; cancel: boolean }, db: Db, now: number): DoOutcome {
  const route = scene.shuttle ? getRoute(db, scene.shuttle.routeId) : undefined;
  if (want.cancel) {
    const r = cancelSeat(db, scene.userId);
    return { ok: r.ok, privateReply: r.message };
  }
  if (!route) return { ok: false, privateReply: "Shuttles leave from a starport, and you aren't at one." };
  const next = seatDestination(db, route);
  if (want.destId && next && next !== want.destId) {
    const name = (id: string) => starportName(db, id);
    return { ok: false, privateReply: `The next shuttle from here flies to **${name(next)}**, not **${name(want.destId)}**, so nothing was booked. Shuttles from here serve the other starports in turn.` };
  }
  const r = bookSeat(db, scene.userId, route.id, now);
  if (!r.ok) return { ok: false, privateReply: r.reason };
  return { ok: true, privateReply: seatMessage(db, r, now, SHUTTLE_CANCEL) };
}

/**
 * For a move that can't be made to another planet: the shuttle. At a starport,
 * this one's; else one on this planet the player knows of (fog of war), else
 * just "a starport" (review, 2026-12-17).
 */
function shuttleHint(db: Db, scene: DoScene, placeId: string): string {
  const here = getLocation(db, scene.locationId);
  const there = getLocation(db, placeId);
  if (!here || !there || here.planet === there.planet) return '';
  if (scene.shuttle) return ' To reach another planet, book a seat on the shuttle here.';
  const ports = new Set(listStarports(db).map((r) => r.hub_location_id));
  const known = scene.places.find((p) => ports.has(p.id) && getLocation(db, p.id)?.planet === here.planet);
  return known ? ` To reach another planet, take a shuttle from ${known.display}.` : ' To reach another planet, take a shuttle from a starport.';
}

/** A move there, from a starport, is a flight (the live request): another planet's starport only. */
function shuttleTarget(db: Db, scene: DoScene, placeId: string): boolean {
  if (!scene.shuttle?.destinations.some((d) => d.id === placeId)) return false;
  return getLocation(db, placeId)?.planet !== getLocation(db, scene.locationId)?.planet;
}

/** A private look-up (2026-12-18): the commands' own words, never narrated. */
function checkReply(db: Db, userId: string, what: CheckWhat, now: number): DoOutcome {
  switch (what) {
    case 'inventory': return { ok: true, privateReply: inventoryText(db, userId) };
    case 'cargo': return { ok: true, privateReply: cargoText(db, userId) };
    case 'credits': return { ok: true, privateReply: balanceText(db, userId) };
    case 'weather': return { ok: true, privateReply: weatherSummary(db, userId).message };
    case 'wanted': return { ok: true, privateReply: wantedList(db, now) };
    case 'map': {
      const [first, ...rest] = mapParts(db, userId, now);
      return { ok: true, privateReply: first, ...(rest.length ? { more: rest } : {}) };
    }
  }
}

/** A room, as /room (2026-12-18): private, never narrated. */
async function roomReply(scene: DoScene, action: Extract<RunnableAction, { kind: 'room' }>, ctx: ExecuteContext): Promise<DoOutcome> {
  const rooms = ctx.hooks.room;
  const { userId } = scene;
  const as = (r: RoomResult): DoOutcome => ({ ok: r.ok, privateReply: r.reply });
  switch (action.action) {
    case 'create': return as(await rooms.create(userId, action.name));
    case 'disband': return as(await rooms.disband(userId));
    case 'key': case 'revoke': {
      // A key goes only to someone still here (review, 2026-12-18): they may have left while the owner was asked.
      const them = getPlayer(ctx.movement.db, action.person.userId);
      if (action.action === 'key' && (them?.state !== 'active' || them.current_location_id !== scene.locationId || !sameArea(ctx.movement.db, userId, action.person.userId))) {
        return { ok: false, privateReply: `${action.person.name} isn't here any more, so no key was given.` };
      }
      return as(await rooms.key(userId, action.person.userId, action.action === 'key' ? 'grant' : 'revoke'));
    }
    case 'leave': {
      // Already out (live report, 2026-12-20): asking to leave never puts them in.
      if (!scene.room) return { ok: false, privateReply: `You aren't in a private room: you're already out in ${scene.place}.` };
      // Out of the room (2026-12-20): private, as entering is. Acting in its thread again takes them back in, so say where to act.
      leaveRoomPresence(ctx.movement.db, userId);
      return { ok: true, privateReply: `You step out of the room, back into ${scene.place}. Act in <#${scene.locationId}> from here: a command or post in the room's thread takes you back in.` };
    }
    case 'enter': {
      const choices = scene.rooms.enterable;
      let room = action.room;
      if (!room) {
        // Private, as /room enter's picker: the list would show which rooms they can get into.
        const picked = choices.length ? await ctx.ask.choice('Which room do you want to enter?', choices.map((r) => r.name)) : null;
        room = picked === null ? null : choices[picked] ?? null;
        if (!room) return { ok: false, privateReply: choices.length ? 'Room entry cancelled (no answer).' : 'There are no rooms here you can enter.' };
      }
      return as(await rooms.enter(userId, room.threadId));
    }
  }
}

/** The actions done with someone here: they must be in the same room, or the same main area (2026-12-20). */
const PERSON_ACTIONS = new Set<RunnableAction['kind']>(['give', 'give_credits', 'trade', 'steal', 'accuse', 'apprehend', 'look_at']);

export async function executeDoAction(scene: DoScene, action: RunnableAction, ctx: ExecuteContext): Promise<DoOutcome> {
  // The facts never name where this happens: the line is posted in that place's channel (2026-12-17).
  const { actor, userId } = scene;
  const db = ctx.movement.db;
  /** A private answer whose act others see (2026-12-19): the short quiet line, at most once per 10 minutes. */
  const seen = (out: DoOutcome, act: VisibleAct): DoOutcome =>
    out.ok && mayShowAct(db, userId, scene.channelId, act, ctx.now) ? { ...out, publicLine: visibleLine(act, actor), quiet: true } : out;
  /**
   * After a wait inside the action (a trade's answer, a thief's pick): either of them stepped into or out of a
   * room since (review, 2026-12-20). Someone who left the place gets the game's own answer, as before.
   */
  const parted = (other: string): boolean => {
    if ((currentRoom(db, userId)?.thread_id ?? null) !== (scene.room?.threadId ?? null)) return true;
    return getPlayer(db, other)?.current_location_id === scene.locationId && !sameArea(db, userId, other);
  };
  // Someone still at the place who has gone into a room, or come out of one, since the scene was read (a 👍 waited):
  // not here with them any more (2026-12-20). Someone who left the place gets the game's own answer, as before.
  if (PERSON_ACTIONS.has(action.kind) && 'person' in action) {
    const them = getPlayer(db, action.person.userId);
    if (them?.current_location_id === scene.locationId && !sameArea(db, userId, action.person.userId)) {
      return { ok: false, privateReply: `${action.person.name} isn't here with you any more.` };
    }
  }
  switch (action.kind) {
    case 'book_shuttle':
      return shuttleSeat(scene, action, db, ctx.now);
    case 'move': {
      // "Fly to <another starport>" read as a move (live, 2026-12-17): from a starport, that's a shuttle seat.
      // Not a starport on this planet: walking there stays a walk (review, 2026-12-17).
      if (shuttleTarget(db, scene, action.placeId)) {
        return shuttleSeat(scene, { destId: action.placeId, destination: action.place, cancel: false }, db, ctx.now);
      }
      const r = await departFor(ctx.movement, userId, action.placeId, action.method);
      if (!r.ok) {
        // Neither the fare nor being short of it is for the others to read, so the narrator isn't told (2026-12-21).
        const why = r.cantPay ? "the ride doesn't work out." : r.reason ?? 'the way is closed';
        return {
          ok: false,
          narration: { facts: [`${actor} tries to set off for ${action.place} but cannot go.`, `Why: ${why}`, `${actor} stays put.`], keep: [actor, action.place] },
          fallbackLine: plainLine`*${actor} can't set off for ${action.place}.*`,
          privateReply: `Cannot move: ${(r.reason ?? 'the way is closed').replace(/\.$/, '')}.${shuttleHint(db, scene, action.placeId)}`,
        };
      }
      const harvest = haulNote(r);
      if (r.instant) return { ok: true, privateReply: `You arrive at ${action.place}.${harvest}` };
      const fare = r.fare ? ` (fare ${r.fare})` : '';
      const eta = r.arriveAt ? ` You will arrive in about ${Math.max(1, Math.round((r.arriveAt - ctx.now) / 1000))}s.` : '';
      // The movement system posts its own (narrated) departure and arrival lines.
      return { ok: true, privateReply: `You set off for ${action.place} by ${action.method}${fare}.${eta}${harvest}` };
    }
    case 'pick_up':
    case 'drop': {
      const r = moveItem(ctx, userId, action.item, action.quantity, action.kind);
      // Fewer than asked for when not all fit (2026-12-21): everyone reads what was taken, only they read the rest.
      const qty = action.item.ref.kind === 'instance' ? 1 : r.qty ?? action.quantity;
      const what = counted(qty, shown(action.item));
      const verb = action.kind === 'pick_up' ? 'picks up' : 'drops';
      if (!r.ok) return { ok: false, privateReply: `Cannot ${action.kind === 'pick_up' ? 'pick up' : 'drop'}: ${r.reason ?? 'not possible'}` };
      return {
        ok: true,
        narration: { facts: [`${actor} ${verb} ${what} ${action.kind === 'pick_up' ? 'from the ground' : 'on the ground'}.`], keep: [actor, shown(action.item)] },
        fallbackLine: plainLine`*${actor} ${verb} ${what}.*`,
        summary: summarize[action.kind === 'pick_up' ? 'pickUp' : 'drop'](actor, qty, shown(action.item)),
        privateReply: `${action.kind === 'pick_up' ? 'Picked up' : 'Dropped'} ${what}.${cantCarryRest(r.left)}`,
      };
    }
    case 'consume': {
      if (action.item.ref.kind !== 'stack') return { ok: false, privateReply: "You can't consume that." };
      const r = consumeForMood(db, userId, action.item.ref.itemId);
      if (!r.ok) return { ok: false, privateReply: r.reason ?? "You can't consume that." };
      const verbs = action.verb === 'drink' ? 'drinks' : 'eats';
      return {
        ok: true,
        narration: { facts: [`${actor} ${verbs} ${article(shown(action.item))}.`], keep: [actor, shown(action.item)] },
        fallbackLine: plainLine`*${actor} ${verbs} ${article(shown(action.item))}.*`,
        summary: summarize.consume(actor, action.verb === 'drink' ? 'drink' : 'eat', shown(action.item)),
        privateReply: `You ${action.verb} the ${shown(action.item)}. (${formatDeltas(r.applied ?? {}) || 'no change'})`,
      };
    }
    case 'harvest': {
      const r = startSession(db, userId, action.method, action.itemId, ctx.now);
      if (!r.ok) return { ok: false, privateReply: r.reason ?? 'Cannot start.' };
      const doing = action.method === 'mine' ? 'mining' : 'gathering';
      return {
        ok: true,
        narration: { facts: [`${actor} starts ${doing} ${action.resource}. It will take a while.`], keep: [actor, action.resource] },
        fallbackLine: plainLine`*${actor} starts ${doing} ${action.resource}.*`,
        summary: summarize.harvest(actor, doing, action.resource),
        privateReply: `${r.full ? FULL_PACK : ''}${doing === 'mining' ? 'Mining' : 'Gathering'} ${action.resource} — ready in ${minutes((r.endsAt ?? ctx.now) - ctx.now)}. You'll collect your share when it finishes.`,
      };
    }
    case 'hunt': {
      const out = resolveEncounter(db, userId, 'monster', action.creatureId, ctx.now, ctx.rng);
      const c = action.creature;
      if (out.outcome === 'rejected') return { ok: false, privateReply: out.reason };
      if (out.outcome === 'died') {
        await applyEncounterDeath(ctx.movement, userId, out, c);
        return { ok: true, privateReply: 'You are slain. You awaken at the respawn point — your corpse lies where you fell.' };
      }
      if (out.outcome === 'escaped') {
        return {
          ok: true,
          narration: { facts: [`${actor} hunts ${article(c)}, loses the fight, and barely escapes alive.`], keep: [actor, c] },
          fallbackLine: plainLine`*${actor} loses a fight with ${article(c)} and barely escapes.*`,
          summary: summarize.fightLost(actor, c),
          privateReply: `You lose the fight with the ${c} but barely escape with your life.`,
        };
      }
      return {
        ok: true,
        narration: {
          facts: [`${actor} hunts ${article(c)} and kills it.`, lootFact(out, `${actor} collects what it left behind (listed separately).`, `What it left behind is too heavy for ${actor} to carry, and stays on the ground.`, 'It leaves nothing of value.')],
          keep: [actor, c],
        },
        fallbackLine: plainLine`*${actor} hunts down ${article(c)}.*`,
        summary: summarize.fightWon(actor, c, drops(db, out.drops), drops(db, out.left)),
        privateReply: `You best the ${c}! ${lootLine(db, out, 'Nothing of value.')}`,
      };
    }
    case 'buy':
    case 'sell': {
      // The price is read again: it may have moved while the question waited.
      const entry = shopListing(db, scene.locationId, ctx.now).find((e) => e.itemId === action.itemId);
      const open = action.kind === 'buy' ? entry?.buyAvailable : entry?.sellAvailable;
      const price = action.kind === 'buy' ? entry?.buyPrice : entry?.sellPrice;
      if (!entry || !open) return { ok: false, privateReply: action.kind === 'buy' ? 'That is no longer for sale here.' : 'The shop no longer buys that.' };
      if (price !== action.unitPrice) return { ok: false, privateReply: `The price has changed (now ${price} credits each) — nothing was ${action.kind === 'buy' ? 'bought' : 'sold'}. Try again.` };
      const r = (action.kind === 'buy' ? buy : sell)(db, userId, action.itemId, action.quantity, ctx.now);
      if (!r.ok) return { ok: false, privateReply: `Cannot ${action.kind}: ${r.reason ?? 'not possible'}` };
      const what = counted(action.quantity, action.item);
      const total = action.quantity * action.unitPrice;
      const verb = action.kind === 'buy' ? 'buys' : 'sells';
      return {
        ok: true,
        narration: { facts: [`${actor} ${verb} ${what} ${action.kind === 'buy' ? 'at the shop' : 'to the shop'} for ${total} credits.`], keep: [actor, action.item] },
        fallbackLine: plainLine`*${actor} ${verb} ${what}.*`,
        summary: summarize[action.kind](actor, action.quantity, action.item, total),
        privateReply: `${action.kind === 'buy' ? 'Bought' : 'Sold'} ${what} for ${total} credits.`,
      };
    }
    case 'gamble': {
      if (action.bet === null) return { ok: false, privateReply: 'No bet was named.' };
      const out = resolveGamble(db, userId, action.game, action.bet, ctx.now, ctx.rng);
      if (out.outcome === 'rejected') return { ok: false, privateReply: out.reason };
      const game = GAME_NAME[action.game];
      const roll = action.game === 'dice' ? `, rolls a ${out.face},` : '';
      const result = out.outcome === 'won' ? `wins ${out.profit} credits` : `loses ${out.loss} credits`;
      return {
        ok: true,
        narration: { facts: [`${actor} bets ${action.bet} credits on ${game}${roll} and ${result}.`], keep: [actor] },
        fallbackLine: plainLine`*${actor} bets ${action.bet} credits on ${game} and ${result}.*`,
        summary: summarize.gamble(actor, action.bet, game, action.game === 'dice' ? out.face ?? null : null, out.outcome === 'won' ? 'wins' : 'loses', out.outcome === 'won' ? out.profit : out.loss),
        privateReply: `${out.outcome === 'won' ? `You win ${out.profit} credits` : `You lose ${out.loss} credits`}${action.game === 'dice' ? ` (rolled ${out.face})` : ''}. Balance: ${out.balance}.`,
      };
    }
    case 'give': {
      const r = giveOne(db, userId, action.person.userId, tradeItem(action.item, action.quantity), ctx.now);
      const what = amountOf(action.item, action.quantity);
      if (!r.ok) return { ok: false, privateReply: `Cannot give: ${r.reason ?? 'not possible'}` };
      return {
        ok: true,
        narration: { facts: [`${actor} gives ${what} to ${action.person.name}.`], keep: [actor, action.person.name, shown(action.item)] },
        // The plain line escapes the names (review, 2026-12-21): "[x](…)" stays text, never a link. Every plain line
        // does, through plainLine (fifth review, 2026-12-30).
        fallbackLine: plainLine`*${actor} gives ${what} to ${action.person.name}.*`,
        summary: summarize.giveItem(actor, action.person.name, action.item.ref.kind === 'instance' ? 1 : action.quantity, shown(action.item)),
        privateReply: `You give ${what} to ${action.person.name}.`,
        ping: action.person.userId, // they know they got something (2026-12-21)
      };
    }
    case 'give_credits': {
      // As /give credits (2026-12-20): the shared rule, re-checked now. Narrated without the amount (2026-12-21):
      // the narrator is never told it, and a number it adds posts the plain line. The recipient is pinged.
      if (action.amount === null) return { ok: false, privateReply: 'No amount was named.' };
      const r = giveCredits(db, userId, action.person.userId, action.amount, ctx.now);
      if (!r.ok) return { ok: false, privateReply: `Cannot give: ${r.reason ?? 'not possible'}` };
      const line = `${actor} hands some credits to ${action.person.name}.`;
      return {
        ok: true,
        narration: { facts: [line], keep: [actor, action.person.name] },
        fallbackLine: plainLine`*${actor} hands some credits to ${action.person.name}.*`,
        summary: summarize.giveCredits(actor, action.person.name), // never the amount
        privateReply: `You give ${action.amount} credits to ${action.person.name}.`,
        ping: action.person.userId,
      };
    }
    case 'steal': {
      // As /steal: the roll first, then (on success) the thief picks, privately. Nothing public on success.
      const victim = action.person.userId;
      const out = attemptSteal(db, userId, victim, ctx.now, ctx.rng);
      if (out.outcome === 'rejected') return { ok: false, privateReply: out.reason };
      if (out.outcome === 'empty') return { ok: false, privateReply: 'They have nothing worth taking.' };
      if (out.outcome === 'caught') {
        await ctx.hooks.caughtStealing(userId, victim, scene.locationId);
        return { ok: true, privateReply: "You were caught in the act! You're now wanted." };
      }
      const { stacks, instances } = holderContents(db, { type: 'player', id: victim });
      const options = [
        ...stacks.map((st) => ({ label: `${st.name} (×${st.quantity})`, name: st.name, ref: { kind: 'stack', itemId: st.itemId, qty: 1 } as TradeItem })),
        ...instances.map((i) => ({ label: `${i.name} (unique)`, name: i.name, ref: { kind: 'instance', instanceId: i.instanceId } as TradeItem })),
      ];
      if (options.length === 0) return { ok: false, privateReply: 'Their pockets turned out empty.' };
      const picked = await ctx.ask.choice('You slip a hand into their belongings — take what?', options.map((o) => o.label));
      const choice = picked === null ? undefined : options[picked];
      if (!choice) return { ok: false, privateReply: 'You think better of it (no answer).' };
      if (parted(victim)) return { ok: false, privateReply: 'They have stepped away: you come up empty.' };
      const r = stealItem(db, userId, victim, choice.ref, ctx.movement.now());
      return { ok: r.ok, privateReply: r.ok ? `You lift ${choice.name}.` : `It slips away: ${r.reason ?? 'not possible'}` };
    }
    case 'accuse': {
      const r = accuse(db, userId, action.person.userId, ctx.now);
      if (!r.ok) return { ok: false, privateReply: `Cannot accuse: ${r.reason ?? 'not possible'}` };
      await ctx.hooks.accused(userId, action.person.userId, scene.locationId, scene.channelId);
      return { ok: true, privateReply: `You accuse ${action.person.name}. They are now wanted.` };
    }
    case 'apprehend': {
      const r = apprehend(db, userId, action.person.userId, ctx.now);
      if (!r.ok) return { ok: false, privateReply: `Cannot apprehend: ${r.reason ?? 'not possible'}` };
      await ctx.hooks.apprehended(userId, action.person.userId, { fromLocationId: r.fromLocationId!, respawnLocationId: r.respawnLocationId! });
      return { ok: true, privateReply: `You apprehend ${action.person.name}. Justice is served.` };
    }
    case 'trade': {
      const offer = amountOf(action.offer, action.offerQuantity);
      const want = counted(action.wantQuantity, action.want);
      // The same words as /trade, in the location channel, pinging only them.
      // Asked where the two of them are (2026-12-20): in the room's thread, if they're in one.
      const yes = await ctx.hooks.askOther(action.person.userId, scene.channelId, `${actor} offers **${offer}** for your **${want}**. Accept?`, TRADE_ANSWER_MS);
      if (yes === 'unavailable') return { ok: false, privateReply: "They couldn't be asked in the channel — try /trade." };
      if (yes === 'timeout') return { ok: false, privateReply: 'The trade offer expired.' };
      if (yes === 'no') return { ok: false, privateReply: `${action.person.name} declined the trade.` };
      // Two minutes may have passed: the narration must not name a place the actor has left.
      if (getPlayer(db, userId)?.current_location_id !== scene.locationId) return { ok: false, privateReply: "You've moved on since — the trade didn't happen." };
      if (parted(action.person.userId)) return { ok: false, privateReply: "You're no longer together — the trade didn't happen." };
      const r = executeTrade(db, userId, action.person.userId, [tradeItem(action.offer, action.offerQuantity)], [{ kind: 'stack', itemId: action.wantItemId, qty: action.wantQuantity }], ctx.movement.now());
      if (!r.ok) return { ok: false, privateReply: `Trade failed: ${r.reason ?? 'not possible'}` };
      return {
        ok: true,
        narration: { facts: [`${actor} trades ${offer} to ${action.person.name} for ${want}. Both agreed.`], keep: [actor, action.person.name, shown(action.offer), action.want] },
        fallbackLine: plainLine`*${actor} trades ${offer} to ${action.person.name} for ${want}.*`,
        summary: summarize.trade(actor, action.person.name, [action.offer.ref.kind === 'instance' ? 1 : action.offerQuantity, shown(action.offer)], [action.wantQuantity, action.want]),
        privateReply: `Trade complete: you gave ${offer} and got ${want}.`,
      };
    }
    case 'look':
      return seen({ ok: true, privateReply: describeScene(scene) }, { kind: 'look' });
    case 'loot': {
      // As /loot: no item named, the player picks from what the remains hold now, and how many (2026-12-21).
      const corpseId = action.remains.corpseId;
      let ref: TradeItem;
      let name: string;
      if (action.item) {
        ref = tradeItem(action.item, action.quantity);
        name = shown(action.item);
      } else {
        const { stacks, instances } = corpseContents(db, corpseId);
        const options = [
          ...stacks.map((st) => ({ label: `${st.name} (×${st.quantity})`, name: st.name, ref: { kind: 'stack', itemId: st.itemId, qty: st.quantity } as TradeItem })),
          ...instances.map((i) => ({ label: `${i.name} (unique)`, name: i.name, ref: { kind: 'instance', instanceId: i.instanceId } as TradeItem })),
        ];
        if (options.length === 0) return { ok: false, privateReply: 'That corpse is empty.' };
        const picked = await ctx.ask.choice('Take what?', options.map((o) => o.label));
        const chosen = picked === null ? undefined : options[picked];
        if (!chosen) return { ok: false, privateReply: 'You leave the remains be (no answer).' };
        ref = chosen.ref;
        name = chosen.name;
        if (ref.kind === 'stack') {
          const amounts = amountChoices(ref.qty, howManyFit(db, userId, ref.itemId, ref.qty));
          const n = amounts.length ? await ctx.ask.choice(`How many ${name}?`, amounts.map((a) => a.label)) : null;
          if (amounts.length && n === null) return { ok: false, privateReply: 'You leave the remains be (no answer).' };
          ref = { ...ref, qty: n === null ? 1 : amounts[n]?.value ?? 1 };
        }
      }
      const r = lootItem(db, userId, corpseId, ref, ctx.movement.now());
      if (!r.ok) return { ok: false, privateReply: `Cannot loot: ${r.reason ?? 'not possible'}` };
      const qty = r.qty ?? 1;
      const what = counted(qty, name);
      const whose = action.remains.own ? 'their own remains' : `the remains of ${action.remains.owner}`;
      return {
        ok: true,
        // The dead character is named in the line, and kept, so their name passes the same checks (review, 2026-12-18).
        narration: { facts: [`${actor} takes ${what} from ${whose}.`], keep: action.remains.own ? [actor] : [actor, action.remains.owner] },
        fallbackLine: plainLine`*${actor} takes ${what} from ${whose}.*`,
        summary: summarize.loot(actor, qty, name, action.remains.own ? null : action.remains.owner),
        privateReply: `You take ${what} from ${action.remains.own ? 'your own remains' : whose}.${cantCarryRest(r.left)}`,
      };
    }
    case 'craft': {
      const r = craft(db, userId, action.recipeId, ctx.now);
      if (!r.ok) return { ok: false, privateReply: `Cannot craft: ${r.reason ?? 'not possible'}` };
      const { inputs, outputs, made, inputList, outputList } = recipeParts(db, action.recipeId);
      return {
        ok: true,
        narration: { facts: [`${actor} crafts ${outputs} from ${inputs}.`], keep: [actor, ...made] },
        fallbackLine: plainLine`*${actor} crafts ${outputs}.*`,
        summary: summarize.craft(actor, outputList, inputList),
        privateReply: `You craft ${outputs}, using ${inputs}.`,
      };
    }
    case 'pillage': {
      const out = resolveEncounter(db, userId, 'ruin', action.ruinId, ctx.now, ctx.rng);
      const ruin = the(action.ruin);
      if (out.outcome === 'rejected') return { ok: false, privateReply: out.reason };
      if (out.outcome === 'died') {
        await applyEncounterDeath(ctx.movement, userId, out, action.ruin, 'ruin');
        return { ok: true, privateReply: 'You are slain. You awaken at the respawn point — your corpse lies where you fell.' };
      }
      if (out.outcome === 'escaped') {
        return {
          ok: true,
          narration: { facts: [`${actor} raids ${ruin}, is driven off, and barely escapes alive.`], keep: [actor, action.ruin] },
          fallbackLine: plainLine`*${actor} raids ${ruin} and barely escapes.*`,
          summary: summarize.raidLost(actor, action.ruin),
          privateReply: `You are driven off from ${ruin} but barely escape with your life.`,
        };
      }
      return {
        ok: true,
        narration: {
          facts: [`${actor} raids ${ruin}.`, lootFact(out, `${actor} comes away with what it held (listed separately).`, `What it holds is too heavy for ${actor} to carry, and stays on the ground.`, 'It holds nothing of value.')],
          keep: [actor, action.ruin],
        },
        fallbackLine: plainLine`*${actor} raids ${ruin}.*`,
        summary: summarize.raidWon(actor, action.ruin, drops(db, out.drops), drops(db, out.left)),
        privateReply: `You raid ${ruin}! ${lootLine(db, out, 'Nothing of value.')}`,
      };
    }
    case 'charter': {
      // As /charter: the flight posts its own lines; the player is told privately.
      if (!action.ship) return { ok: false, privateReply: 'No ship was chosen.' };
      const r = await beginCharter(ctx.movement, userId, action.destId, action.ship.instanceId);
      if (!r.ok) return { ok: false, privateReply: `Cannot charter: ${r.reason ?? 'not possible'}` };
      const source = getRoute(db, scene.locationId);
      const fuel = source ? charterCost(source, action.ship).fuel : 0;
      const eta = r.arriveAt ? Math.round((r.arriveAt - ctx.movement.now()) / 1000) : 0;
      return { ok: true, privateReply: `Chartered to ${action.destination} — ${fuel} fuel, arriving in ~${eta}s.${haulNote(r)}` };
    }
    case 'cargo': {
      // As /cargo (2026-12-21). Others read what one item was and how many moved; for everything, never the list.
      const { dir, item, ship } = action;
      if (!ship) return { ok: false, privateReply: 'No ship was chosen.' };
      const load = dir === 'load';
      // Counted now, not when they typed: all of it is all there is, and never more is asked for than that.
      const there = item ? cargoItems(db, load ? { type: 'player', id: userId } : holdOf(ship.instanceId)).find((i) => sameItem(i.ref, item.ref)) : undefined;
      const have = there?.have ?? 1;
      let quantity = action.quantity;
      if (quantity === 'ask') {
        const now = cargoShips(db, userId).find((s) => s.instanceId === ship.instanceId);
        const amounts = there && now ? amountChoices(have, fitting(cargoRoom(db, userId, now, dir), unitWeight(db, there.itemId), have), load ? 'fit' : undefined) : [];
        const n = amounts.length ? await ctx.ask.choice(`How many ${there!.name}?`, amounts.map((a) => a.label)) : null;
        if (amounts.length && n === null) return { ok: false, privateReply: 'You leave it where it is (no answer).' };
        quantity = n === null ? 1 : amounts[n]?.value ?? 1;
      }
      const r = moveCargo(db, userId, ship.instanceId, dir, item ? tradeItem(item, Math.min(quantity ?? have, have)) : 'everything', ctx.movement.now());
      if (!r.ok) return { ok: false, privateReply: `Cannot ${dir}: ${r.reason ?? 'not possible'}` };
      const all = r.left.length === 0;
      const lot = load ? (all ? 'their whole pack' : 'part of their pack') : all ? 'all the cargo' : 'part of the cargo';
      const qty = r.moved[0].qty;
      const did = load ? 'loads' : 'unloads';
      const way = load ? 'onto' : 'from';
      return {
        ok: true,
        narration: item
          ? { facts: [`${actor} ${did} ${counted(qty, shown(item))} ${way} their own ship, ${article(ship.name)}.`], keep: [actor, shown(item)] }
          : { facts: [`${actor} ${did} ${lot} ${way} their own ship, ${article(ship.name)}.`, 'What was moved is not said.'], keep: [actor] },
        fallbackLine: plainLine`*${actor} ${did} ${item ? counted(qty, shown(item)) : lot} ${way} their ${ship.name}.*`,
        summary: summarize[load ? 'loadShip' : 'unloadShip'](actor, item ? [qty, shown(item)] : lot, ship.name),
        privateReply: movedText(dir, ship.label, r),
      };
    }
    case 'room':
      return roomReply(scene, action, ctx);
    case 'pay_fine': {
      // Only the fine the player was asked about (review, 2026-12-18): it may change while they're asked.
      const live = getWantedStatus(db, userId, ctx.now);
      if (live?.finable && live.fine !== action.fine) {
        return { ok: false, privateReply: `Your fine is now ${live.fine} credits, not what you were asked about, so nothing was paid. Try again.` };
      }
      // /payfine's own words; private, never narrated.
      const r = payFine(db, userId, ctx.now);
      if (!r.ok) return { ok: false, privateReply: `Cannot pay fine: ${r.reason ?? 'not possible'}` };
      await ctx.hooks.paidFine(userId, r);
      return { ok: true, privateReply: paidFineText(r) };
    }
    case 'check':
      return seen(checkReply(db, userId, action.what, ctx.now), { kind: 'check', what: action.what });
    case 'look_at': {
      // The game's own /look, once (it counts toward knowing them): the card, and the notice under the same limits.
      const out = lookAt(db, userId, action.person.userId, ctx.now);
      if (!out.ok) return { ok: false, privateReply: out.message };
      // Seen (2026-12-19): the short line, which stands for the notice and uses it up. Within its 10 minutes, the
      // notice as /look gives it. /look itself stays the discreet way.
      const shown = mayShowAct(db, userId, scene.channelId, { kind: 'look_at', target: action.person.userId }, ctx.now);
      if (shown && out.noticed) shouldPostNotice(db, userId, action.person.userId, ctx.now);
      const notice = !shown && out.noticed && shouldPostNotice(db, userId, action.person.userId, ctx.now);
      return {
        ok: true,
        card: out,
        // Unnoticed, the card says it all, as with /look.
        privateReply: out.noticed ? noticedYou(out.profile.name) : '',
        ...(shown
          ? { publicLine: visibleLine({ kind: 'look_at', target: out.profile.name }, actor), quiet: true as const }
          : notice ? { publicLine: noticeLine(out.profile.name, out.lookerName), quiet: true as const } : {}),
      };
    }
    case 'roleplay':
      return {
        ok: true,
        narration: { facts: [`${actor} ${action.summary.replace(/[.!?]+$/, '')}.`, 'This is roleplay: nothing changes in the game.'], keep: [actor] },
        fallbackLine: plainLine`*${actor} ${action.summary.replace(/[.!?]+$/, '')}.*`,
        // Nothing to add to the posted line: no "Done." (the user, 2026-12-17: "It's unnecessary and fills the chat").
        privateReply: '',
      };
  }
}
