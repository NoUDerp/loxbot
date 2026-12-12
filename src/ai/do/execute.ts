/**
 * Runs a checked `/do` action through the same game code the slash commands
 * use, and describes the result: facts for the narrator (absent when the game
 * posts its own line, or when nothing public should be said), a plain line
 * written by code for when narration is withheld, code-written subtext, and
 * the private reply. Everything is revalidated by the game functions.
 */
import { getItemDef } from '../../db/repositories/itemDefs.js';
import type { MovementDeps } from '../../types.js';
import { formatDeltas } from '../../discord/moodFormat.js';
import { departFor } from '../../world/depart.js';
import { applyEncounterDeath, resolveEncounter } from '../../world/encounters.js';
import { dropInstance, dropStack, pickUpInstance, pickUpStack } from '../../world/inventory.js';
import { startSession } from '../../world/mining.js';
import { consumeForMood } from '../../world/mood.js';
import type { DoScene, SceneItem } from './scene.js';
import type { DoAction } from './tools.js';

export interface DoOutcome {
  /** Whether the game carried the action out. */
  ok: boolean;
  /** What the narrator writes from; absent = no `/do` line is posted. */
  narration?: { facts: string[]; keep: string[] };
  /** Posted instead when the narration is withheld or fails. */
  fallbackLine?: string;
  /** Code-written subtext under the public line (e.g. a hunt's loot). */
  subtext?: string;
  privateReply: string;
}

export type RunnableAction = Exclude<DoAction, { kind: 'clarify' | 'refuse' | 'invalid' }>;

export interface ExecuteContext {
  movement: MovementDeps;
  now: number;
  rng: () => number;
}

const counted = (n: number, name: string) => (n > 1 ? `${n}× ${name}` : name);
/** What players read: the game's own name, not the model's unique label. */
const shown = (i: SceneItem) => i.display;
const article = (name: string) => (/^[aeiou]/i.test(name) ? `an ${name}` : `a ${name}`);
const minutes = (ms: number) => `~${Math.max(1, Math.round(ms / 60_000))} min`;

function moveItem(ctx: ExecuteContext, userId: string, item: SceneItem, quantity: number, dir: 'pick_up' | 'drop') {
  const db = ctx.movement.db;
  if (item.ref.kind === 'instance') return dir === 'pick_up' ? pickUpInstance(db, userId, item.ref.instanceId, ctx.now) : dropInstance(db, userId, item.ref.instanceId, ctx.now);
  return dir === 'pick_up' ? pickUpStack(db, userId, item.ref.itemId, quantity) : dropStack(db, userId, item.ref.itemId, quantity);
}

/** The place, as code describes it to the player who looked (no AI). */
export function describeScene(s: DoScene): string {
  const list = (xs: string[]) => (xs.length ? xs.join(', ') : 'nothing');
  const reachable = s.places.filter((p) => p.reachable).map((p) => p.name);
  return [
    `**${s.place}** (${s.planet})`,
    `Paths: ${reachable.length ? reachable.join(', ') : 'none'}`,
    `Here: ${s.present.length ? s.present.join(', ') : 'no one else'}`,
    `On the ground: ${list(s.ground.map((i) => counted(i.quantity, i.name)))}`,
    ...(s.creatures.length ? [`Creatures: ${s.creatures.map((c) => c.name).join(', ')}`] : []),
    ...(s.resources.length ? [`Can be harvested: ${s.resources.map((r) => `${r.name} (${r.method})`).join(', ')}`] : []),
  ].join('\n');
}

export async function executeDoAction(scene: DoScene, action: RunnableAction, ctx: ExecuteContext): Promise<DoOutcome> {
  const { actor, userId, place } = scene;
  const db = ctx.movement.db;
  switch (action.kind) {
    case 'move': {
      const r = await departFor(ctx.movement, userId, action.placeId, action.method);
      if (!r.ok) {
        return {
          ok: false,
          narration: { facts: [`${actor} tries to set off for ${action.place} but cannot go.`, `Why: ${r.reason ?? 'the way is closed'}`, `${actor} stays at ${place}.`], keep: [actor, action.place] },
          fallbackLine: `*${actor} can't set off for ${action.place}.*`,
          privateReply: `Cannot move: ${r.reason ?? 'the way is closed'}.`,
        };
      }
      const harvest = r.harvested ? ` You stop harvesting and pocket ${r.harvested}.` : '';
      if (r.instant) return { ok: true, privateReply: `You arrive at ${action.place}.${harvest}` };
      const fare = r.fare ? ` (fare ${r.fare})` : '';
      const eta = r.arriveAt ? ` You will arrive in about ${Math.max(1, Math.round((r.arriveAt - ctx.now) / 1000))}s.` : '';
      // The movement system posts its own (narrated) departure and arrival lines.
      return { ok: true, privateReply: `You set off for ${action.place} by ${action.method}${fare}.${eta}${harvest}` };
    }
    case 'pick_up':
    case 'drop': {
      const r = moveItem(ctx, userId, action.item, action.quantity, action.kind);
      const what = counted(action.item.ref.kind === 'instance' ? 1 : action.quantity, shown(action.item));
      const verb = action.kind === 'pick_up' ? 'picks up' : 'drops';
      if (!r.ok) return { ok: false, privateReply: `Cannot ${action.kind === 'pick_up' ? 'pick up' : 'drop'}: ${r.reason ?? 'not possible'}` };
      return {
        ok: true,
        narration: { facts: [`${actor} ${verb} ${what} ${action.kind === 'pick_up' ? 'from the ground' : 'on the ground'} at ${place}.`], keep: [actor, shown(action.item)] },
        fallbackLine: `*${actor} ${verb} ${what}.*`,
        privateReply: `${action.kind === 'pick_up' ? 'Picked up' : 'Dropped'} ${what}.`,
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
        fallbackLine: `*${actor} ${verbs} ${article(shown(action.item))}.*`,
        privateReply: `You ${action.verb} the ${shown(action.item)}. (${formatDeltas(r.applied ?? {}) || 'no change'})`,
      };
    }
    case 'harvest': {
      const r = startSession(db, userId, action.method, action.itemId, ctx.now);
      if (!r.ok) return { ok: false, privateReply: r.reason ?? 'Cannot start.' };
      const doing = action.method === 'mine' ? 'mining' : 'gathering';
      return {
        ok: true,
        narration: { facts: [`${actor} starts ${doing} ${action.resource} at ${place}. It will take a while.`], keep: [actor, action.resource] },
        fallbackLine: `*${actor} starts ${doing} ${action.resource}.*`,
        privateReply: `${doing === 'mining' ? 'Mining' : 'Gathering'} ${action.resource} — ready in ${minutes((r.endsAt ?? ctx.now) - ctx.now)}. You'll collect your share when it finishes.`,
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
          narration: { facts: [`${actor} hunts ${article(c)} at ${place}, loses the fight, and barely escapes alive.`], keep: [actor, c] },
          fallbackLine: `*${actor} loses a fight with ${article(c)} and barely escapes.*`,
          subtext: 'Defeated · escaped with their life.',
          privateReply: `You lose the fight with the ${c} but barely escape with your life.`,
        };
      }
      const loot = out.drops.map((d) => `${d.qty}× ${getItemDef(db, d.itemId)?.name ?? d.itemId}`).join(', ');
      const lootLine = loot ? `Loot: ${loot}.` : 'Nothing of value.';
      return {
        ok: true,
        narration: {
          facts: [`${actor} hunts ${article(c)} at ${place} and kills it.`, loot ? `${actor} collects what it left behind (listed separately).` : 'It leaves nothing of value.'],
          keep: [actor, c],
        },
        fallbackLine: `*${actor} hunts down ${article(c)}.*`,
        subtext: `Victory · ${lootLine}`,
        privateReply: `You best the ${c}! ${lootLine}`,
      };
    }
    case 'look':
      return { ok: true, privateReply: describeScene(scene) };
    case 'roleplay':
      return {
        ok: true,
        narration: { facts: [`${actor} ${action.summary.replace(/[.!?]+$/, '')}.`, 'This is roleplay: nothing changes in the game.'], keep: [actor] },
        fallbackLine: `*${actor} ${action.summary.replace(/[.!?]+$/, '')}.*`,
        privateReply: 'Done.',
      };
  }
}
