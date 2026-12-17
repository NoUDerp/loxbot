/**
 * A starport's departures board on Discord (2026-12-17): one message, pinned,
 * edited in place, with a "Book a seat" button. Replaces the boarding post the
 * shuttle used to make every few minutes. What it says: src/world/departures.ts.
 */
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
  type ButtonInteraction, type Client,
} from 'discord.js';
import { deleteStarportBoard, getStarportBoard, saveStarportBoard } from '../db/repositories/starportBoards.js';
import { getRoute } from '../db/repositories/transitRoutes.js';
import { boardView, toggleSeat } from '../world/departures.js';
import type { Db } from '../types.js';
import { NO_PINGS } from './aiIdentity.js';

/** The booking button's custom id is this plus the starport's id; interactionCreate routes it (it works after a restart). */
export const SEAT_PREFIX = 'shuttle:seat:';
/** Discord's "Unknown Message": the board was deleted, so post a new one. */
const UNKNOWN_MESSAGE = 10008;
/** An unchanged board is still checked this often (a forced fetch), so a deleted one comes back. */
export const VERIFY_EVERY_MS = 5 * 60_000;

interface BoardMessage {
  id: string;
  edit(payload: unknown): Promise<unknown>;
  pin(): Promise<unknown>;
  delete(): Promise<unknown>;
}
interface BoardChannel {
  isSendable(): boolean;
  send(payload: unknown): Promise<BoardMessage>;
  messages: { fetch(options: { message: string; force: true }): Promise<BoardMessage> };
}

async function channelFor(client: Client, channelId: string): Promise<BoardChannel | null> {
  const channel = (await client.channels.fetch(channelId).catch(() => null)) as unknown as BoardChannel | null;
  return channel && typeof channel.isSendable === 'function' && channel.isSendable() && channel.messages ? channel : null;
}

function payload(routeId: string, content: string, open: boolean) {
  const button = new ButtonBuilder().setCustomId(`${SEAT_PREFIX}${routeId}`).setLabel('Book a seat').setEmoji('🚀')
    .setStyle(ButtonStyle.Primary).setDisabled(!open);
  return { content, components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)], allowedMentions: NO_PINGS };
}

const isGone = (error: unknown) => (error as { code?: number } | null)?.code === UNKNOWN_MESSAGE;

/** Per server: when each board was last seen to exist, and which boards are being refreshed right now. */
const verifiedAt = new WeakMap<Db, Map<string, number>>();
const busy = new WeakMap<Db, Set<string>>();
const mapFor = <T>(store: WeakMap<Db, T>, db: Db, make: () => T): T => {
  let v = store.get(db);
  if (!v) store.set(db, (v = make()));
  return v;
};

/**
 * Bring a starport's board up to date. Unchanged: no Discord calls, except a
 * check every VERIFY_EVERY_MS (or when `force`, as on startup) that it still
 * exists. Changed: an edit. A new pinned post the first time, or when the old
 * one is gone (Unknown Message, on the fetch or the edit). Any other error
 * leaves it for the next tick. One refresh per board at a time, so overlapping
 * ticks can't post two.
 */
export async function refreshBoard(client: Client, db: Db, routeId: string, opts: { now?: number; force?: boolean } = {}): Promise<void> {
  const inProgress = mapFor(busy, db, () => new Set<string>());
  if (inProgress.has(routeId)) return;
  inProgress.add(routeId);
  try {
    await refresh(client, db, routeId, opts.now ?? Date.now(), opts.force ?? false);
  } finally {
    inProgress.delete(routeId);
  }
}

async function refresh(client: Client, db: Db, routeId: string, now: number, force: boolean): Promise<void> {
  const route = getRoute(db, routeId);
  if (!route) return;
  const view = boardView(db, route, now);
  // The button's state is part of what was shown.
  const shown = `${view.open ? 'open' : 'closed'}\n${view.content}`;
  const stored = getStarportBoard(db, routeId);
  const verified = mapFor(verifiedAt, db, () => new Map<string, number>());
  const due = force || now - (verified.get(routeId) ?? 0) >= VERIFY_EVERY_MS;
  if (stored?.content === shown && !due) return;
  const channel = await channelFor(client, route.hub_location_id);
  if (!channel) return;
  const body = payload(routeId, view.content, view.open);
  if (stored) {
    let gone = false;
    // Forced: a cached copy would hide a deletion the bot wasn't told about.
    const message = await channel.messages.fetch({ message: stored.message_id, force: true }).catch((error: unknown) => {
      gone = isGone(error);
      return null;
    });
    if (message) {
      if (stored.content !== shown) {
        const edited = await message.edit(body).then(() => true, (error: unknown) => {
          if (!isGone(error)) throw error;
          return false;
        });
        if (edited) saveStarportBoard(db, { route_id: routeId, message_id: message.id, content: shown });
        else gone = true;
      }
      if (!gone) {
        verified.set(routeId, now);
        return;
      }
    }
    if (!gone) return;
  }
  // The starport may have been removed while this waited on Discord.
  if (!getRoute(db, routeId)) return;
  const sent = await channel.send(body).catch(() => null);
  if (!sent) return;
  saveStarportBoard(db, { route_id: routeId, message_id: sent.id, content: shown });
  verified.set(routeId, now);
  await sent.pin().catch(() => {});
}

/** A starport was removed: delete its board (best effort) and the record. */
export async function removeBoard(client: Client, db: Db, routeId: string): Promise<void> {
  const stored = getStarportBoard(db, routeId);
  if (!stored) return;
  deleteStarportBoard(db, routeId);
  // A starport's id is its location's channel id (/gm starport add), and the route may already be gone.
  const channel = await channelFor(client, routeId);
  const message = await channel?.messages.fetch({ message: stored.message_id, force: true }).catch(() => null);
  await message?.delete().catch(() => {});
}

/** The board's button: book a seat, or give it up. The reply is private. */
export async function handleSeatButton(interaction: ButtonInteraction, db: Db, now: number = Date.now()): Promise<void> {
  const routeId = interaction.customId.slice(SEAT_PREFIX.length);
  const result = toggleSeat(db, interaction.user.id, routeId, now);
  await interaction.reply({ content: result.message, flags: MessageFlags.Ephemeral, allowedMentions: NO_PINGS });
}
