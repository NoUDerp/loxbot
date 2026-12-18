/**
 * The private look-ups a player makes about themselves and the world —
 * inventory, credits, map, weather, who is wanted — as text. Shared by the
 * slash commands (/inventory, /balance, /map, /weather, /wanted) and `/do`'s
 * `check` (2026-12-18), so both say the same thing.
 */
import { listWanted } from '../db/repositories/wanted.js';
import { getBalance, getPlayer } from '../db/repositories/players.js';
import type { Db } from '../types.js';
import { recordDiscovery } from './discovery.js';
import { holderContents } from './inventory.js';
import { getWantedStatus } from './law.js';
import { buildMapModel, renderMapText, splitForDiscord } from './mapView.js';
import { conditionFor } from './weatherEffects.js';

const active = (db: Db, userId: string) => {
  const p = getPlayer(db, userId);
  return p && p.state === 'active' ? p : null;
};

export function inventoryText(db: Db, userId: string): string {
  if (!active(db, userId)) return 'You need to /register a character first.';
  const { stacks, instances } = holderContents(db, { type: 'player', id: userId });
  if (stacks.length === 0 && instances.length === 0) return 'Your pack is empty.';
  const lines: string[] = ['🎒 **Inventory**'];
  for (const s of stacks) lines.push(`• ${s.name} ×${s.quantity} _(${s.rarity})_`);
  for (const i of instances) lines.push(`• ${i.name} _(${i.rarity}, unique)_`);
  return lines.join('\n');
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
