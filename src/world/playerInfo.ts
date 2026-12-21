/**
 * The private look-ups a player makes about themselves and the world —
 * inventory, a ship's hold, credits, map, weather, who is wanted — as text. Shared by the
 * slash commands (/inventory, /cargo view, /balance, /map, /weather, /wanted) and `/do`'s
 * `check` (2026-12-18), so both say the same thing.
 */
import { listWanted } from '../db/repositories/wanted.js';
import { getBalance, getPlayer } from '../db/repositories/players.js';
import { countedItem } from '../lib/amountChoices.js';
import type { Db, Holder } from '../types.js';
import { cargoShips, type CargoResult, type Moved } from './cargo.js';
import { carryLimit, kg, kgOf, unitWeight, weightOf } from './carry.js';
import { recordDiscovery } from './discovery.js';
import { holderContents, holdOf } from './inventory.js';
import { getWantedStatus } from './law.js';
import { buildMapModel, renderMapText, splitForDiscord } from './mapView.js';
import { conditionFor } from './weatherEffects.js';

const active = (db: Db, userId: string) => {
  const p = getPlayer(db, userId);
  return p && p.state === 'active' ? p : null;
};

export function inventoryText(db: Db, userId: string): string {
  if (!active(db, userId)) return 'You need to /register a character first.';
  const pack = { type: 'player', id: userId } as const;
  const limit = carryLimit(db, userId);
  const lines = contentLines(db, pack);
  if (lines.length === 0) return `Your pack is empty. You can carry ${kg(limit)}.`;
  return withinLines(`🎒 **Inventory**: ${kgOf(weightOf(db, pack), limit)}`, lines, MESSAGE_MAX);
}

/** Room for what a reply adds around it (Discord allows 2,000). */
const MESSAGE_MAX = 1_900;

/** What a pack or a hold has, a line each, with its weight (2026-12-21); a ship shows how full its hold is. */
function contentLines(db: Db, holder: Holder): string[] {
  const { stacks, instances } = holderContents(db, holder);
  const holds = new Map((holder.type === 'player' ? cargoShips(db, holder.id) : []).map((s) => [s.instanceId, s.holdG]));
  return [
    ...stacks.map((s) => `• ${s.name} ×${s.quantity} _(${s.rarity})_ · ${kg(unitWeight(db, s.itemId) * s.quantity)}`),
    ...instances.map((i) => {
      const hold = holds.get(i.instanceId);
      return `• ${i.name} _(${i.rarity}, unique)_ · ${hold === undefined ? kg(unitWeight(db, i.itemId)) : `hold ${kgOf(weightOf(db, holdOf(i.instanceId)), hold)}`}`;
    }),
  ];
}

/** A heading and as many of the lines as fit, then how many were left out. */
function withinLines(head: string, lines: readonly string[], max: number, sep = '\n'): string {
  let out = head;
  for (const [i, line] of lines.entries()) {
    const more = `…and ${lines.length - i} more`;
    const next = `${out}${i === 0 && sep !== '\n' ? '' : sep}${line}`;
    // The last line needs no room for "more" after it.
    if (next.length + (i === lines.length - 1 ? 0 : sep.length + more.length) > max) return `${out}${sep}${more}`;
    out = next;
  }
  return out;
}

/** `/cargo view`: each ship and what's in it. Every ship gets its share of the message. */
export function cargoText(db: Db, userId: string): string {
  if (!active(db, userId)) return 'You need to /register a character first.';
  const ships = cargoShips(db, userId);
  if (ships.length === 0) return 'You do not own a ship.';
  const share = Math.floor(MESSAGE_MAX / ships.length) - 1;
  const parts = ships.map((s) => {
    const hold = holdOf(s.instanceId);
    const lines = contentLines(db, hold);
    return withinLines(`🚀 **${s.label}**: ${kgOf(weightOf(db, hold), s.holdG)}`, lines.length ? lines : ['• Nothing in the hold'], share);
  });
  return withinLines(parts[0], parts.slice(1), MESSAGE_MAX);
}

/** What loading or unloading did, and what stayed where it was. */
export function movedText(dir: 'load' | 'unload', ship: string, { moved, left }: CargoResult): string {
  const list = (head: string, items: readonly Moved[]) => `${withinLines(head, items.map((i) => countedItem(i.qty, i.name)), MESSAGE_MAX / 2, ', ')}.`;
  const stays = dir === 'load' ? 'No room in the hold for the rest: ' : 'Too heavy to carry, so still in the hold: ';
  return [list(dir === 'load' ? `Loaded onto your ${ship}: ` : `Unloaded from your ${ship}: `, moved), ...(left.length ? [list(stays, left)] : [])].join(' ');
}

export function balanceText(db: Db, userId: string): string {
  if (!active(db, userId)) return 'You need to register a character first.';
  return `💳 You have ${getBalance(db, userId)} credits.`;
}

/** The private map, in parts that each fit one Discord message. */
export function mapParts(db: Db, userId: string, now: number): string[] {
  const player = active(db, userId);
  if (!player) return ['You need to /register a character first.'];
  // Defensive: ensure the current location + neighbors are on the map.
  if (player.current_location_id) recordDiscovery(db, userId, player.current_location_id, now);
  const model = buildMapModel(db, userId, now);
  if (!model) return ['Your map could not be built right now. Please try again, or contact an admin if this persists.'];
  return splitForDiscord(renderMapText(model));
}

export function weatherSummary(db: Db, userId: string): { ok: boolean; message: string } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    return { ok: false, message: 'You need a character at a location to check the weather.' };
  }
  const cond = conditionFor(db, player.current_location_id);
  if (!cond) {
    return { ok: true, message: 'The air here is calm — no weather to speak of.' };
  }
  const emoji = cond.emoji ? `${cond.emoji} ` : '';
  const effect = cond.blocks_travel
    ? 'Travel is blocked.'
    : cond.travel_multiplier !== 1
      ? `Travel takes ×${cond.travel_multiplier} as long.`
      : 'Travel is unaffected.';
  return { ok: true, message: `${emoji}**${cond.name}** — ${cond.description || 'Current conditions.'}\n${effect}` };
}

const timeLeft = (untilMs: number, now: number) => `${Math.max(0, Math.round((untilMs - now) / 60000))} min`;

/** One character's wanted status, by user id (`fallbackName` when they have no character). */
export function wantedOne(db: Db, userId: string, fallbackName: string, now: number): string {
  const w = getWantedStatus(db, userId, now);
  const name = getPlayer(db, userId)?.character_name ?? fallbackName;
  return w
    ? `**${name}** is WANTED for ${w.crime}. Fine: ${w.fine}${w.finable ? '' : ' (unpayable)'}. Expires in ${timeLeft(w.wanted_until, now)}.`
    : `**${name}** is not wanted.`;
}

/** Everyone wanted now. */
export function wantedList(db: Db, now: number): string {
  const lines = listWanted(db, now).map((w) => `• ${getPlayer(db, w.user_id)?.character_name ?? w.user_id} — ${w.crime} (${timeLeft(w.wanted_until, now)})`);
  return lines.length ? `**Wanted:**\n${lines.join('\n')}` : 'No one is currently wanted.';
}
