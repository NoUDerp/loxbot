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

interface BoardMessage {
  id: string;
  edit(payload: unknown): Promise<unknown>;
  pin(): Promise<unknown>;
  delete(): Promise<unknown>;
}
interface BoardChannel {
  isSendable(): boolean;
  send(payload: unknown): Promise<BoardMessage>;
  messages: { fetch(id: string): Promise<BoardMessage> };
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

/**
 * Bring a starport's board up to date: no Discord calls when it shows the same;
 * an edit when it changed; a new pinned post the first time, or when the old
 * one was deleted. Any other error leaves it for the next tick (no duplicates).
 */
export async function refreshBoard(client: Client, db: Db, routeId: string): Promise<void> {
  const route = getRoute(db, routeId);
  if (!route) return;
  const view = boardView(db, route);
  // The button's state is part of what was shown.
  const shown = `${view.open ? 'open' : 'closed'}\n${view.content}`;
  const stored = getStarportBoard(db, routeId);
  if (stored?.content === shown) return;
  const channel = await channelFor(client, route.hub_location_id);
  if (!channel) return;
  const body = payload(routeId, view.content, view.open);
  if (stored) {
    let gone = false;
    const message = await channel.messages.fetch(stored.message_id).catch((error: { code?: number }) => {
      gone = error?.code === UNKNOWN_MESSAGE;
      return null;
    });
    if (message) {
      await message.edit(body);
      saveStarportBoard(db, { route_id: routeId, message_id: message.id, content: shown });
      return;
    }
    if (!gone) return;
  }
  const sent = await channel.send(body).catch(() => null);
  if (!sent) return;
  await sent.pin().catch(() => {});
  saveStarportBoard(db, { route_id: routeId, message_id: sent.id, content: shown });
}

/** A starport was removed: delete its board (best effort) and the record. */
export async function removeBoard(client: Client, db: Db, routeId: string): Promise<void> {
  const stored = getStarportBoard(db, routeId);
  if (!stored) return;
  deleteStarportBoard(db, routeId);
  // A starport's id is its location's channel id (/gm starport add), and the route may already be gone.
  const channel = await channelFor(client, routeId);
  const message = await channel?.messages.fetch(stored.message_id).catch(() => null);
  await message?.delete().catch(() => {});
}

/** The board's button: book a seat, or give it up. The reply is private. */
export async function handleSeatButton(interaction: ButtonInteraction, db: Db, now: number = Date.now()): Promise<void> {
  const routeId = interaction.customId.slice(SEAT_PREFIX.length);
  const result = toggleSeat(db, interaction.user.id, routeId, now);
  await interaction.reply({ content: result.message, flags: MessageFlags.Ephemeral, allowedMentions: NO_PINGS });
}
