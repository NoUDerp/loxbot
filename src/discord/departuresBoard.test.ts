import Database from 'better-sqlite3';
import type { ButtonInteraction, Client } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { createRoute } from '../db/repositories/transitRoutes.js';
import { createFlight, listPassengers } from '../db/repositories/flights.js';
import { getStarportBoard } from '../db/repositories/starportBoards.js';
import type { TransitRouteRow } from '../types.js';
import { handleSeatButton, refreshBoard, removeBoard, SEAT_PREFIX } from './departuresBoard.js';

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 17, 14, 0);
const port = (id: string, next: number): TransitRouteRow => ({
  id, hub_location_id: id, dest_location_id: '', vehicle_channel_id: `${id}-veh`,
  flight_duration: MIN, departure_interval: 5 * MIN, boarding_window: MIN, next_departure_at: next, charter_fuel_cost: 0, rotation: 0,
});
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'hub', planet: 'retaw', place: 'port', name: 'Retaw Port', now: 0 });
  upsertLocation(db, { id: 'dock', planet: 'vael', place: 'dock', name: 'Vael Dock', now: 0 });
  createRoute(db, port('hub', T0 + 5 * MIN));
  createRoute(db, port('dock', T0 + 99 * MIN));
  createPlayer(db, { userId: 'u1', characterName: 'Derpy', species: 'human', locationId: 'hub', now: 0 });
  return db;
}

type Payload = { content: string; components: { toJSON(): { components: { custom_id: string; disabled?: boolean; label: string }[] } }[]; allowedMentions: unknown };
function discord(opts: { sendable?: boolean; fetchError?: { code: number } } = {}) {
  const messages = new Map<string, { id: string; edit: ReturnType<typeof vi.fn>; pin: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> }>();
  let n = 0;
  const make = (id: string) => ({ id, edit: vi.fn(async () => {}), pin: vi.fn(async () => {}), delete: vi.fn(async () => {}) });
  const send = vi.fn<(p: Payload) => Promise<ReturnType<typeof make>>>(async () => { const m = make(`m${++n}`); messages.set(m.id, m); return m; });
  const channel = {
    isSendable: () => opts.sendable ?? true,
    send,
    messages: { fetch: vi.fn(async (id: string) => { if (opts.fetchError) throw opts.fetchError; const m = messages.get(id); if (!m) throw { code: 10008 }; return m; }) },
  };
  const client = { channels: { fetch: vi.fn(async () => channel) } } as unknown as Client;
  return { client, channel, send, messages };
}
const button = (p: Payload) => p.components[0]!.toJSON().components[0]!;

describe('refreshBoard', () => {
  it('posts the board once, pinned, with a greyed-out button while not boarding; no pings', async () => {
    const db = world();
    const d = discord();
    await refreshBoard(d.client, db, 'hub');
    expect(d.send).toHaveBeenCalledTimes(1);
    const payload = d.send.mock.calls[0]![0];
    expect(payload.content).toMatch(/^🚀 \*\*Departures\*\*\nNext shuttle: \*\*Vael Dock\*\*/);
    expect(button(payload)).toMatchObject({ custom_id: `${SEAT_PREFIX}hub`, disabled: true, label: 'Book a seat' });
    expect(payload.allowedMentions).toEqual({ parse: [] });
    expect(d.messages.get('m1')!.pin).toHaveBeenCalled();
    expect(getStarportBoard(db, 'hub')?.message_id).toBe('m1');
  });

  it('makes no Discord calls when nothing changed, and edits the same message when it did', async () => {
    const db = world();
    const d = discord();
    await refreshBoard(d.client, db, 'hub');
    d.channel.messages.fetch.mockClear();
    (d.client.channels.fetch as ReturnType<typeof vi.fn>).mockClear();
    await refreshBoard(d.client, db, 'hub');
    expect(d.client.channels.fetch).not.toHaveBeenCalled();
    db.prepare("UPDATE transit_routes SET dest_location_id = 'dock' WHERE id = 'hub'").run();
    createFlight(db, { route_id: 'hub', kind: 'scheduled', phase: 'boarding', depart_at: T0 + 5 * MIN, arrive_at: T0 + 6 * MIN });
    await refreshBoard(d.client, db, 'hub');
    expect(d.send).toHaveBeenCalledTimes(1); // no new post
    const edit = d.messages.get('m1')!.edit.mock.calls[0]![0] as Payload;
    expect(edit.content).toMatch(/Now boarding: \*\*Vael Dock\*\*/);
    expect(button(edit).disabled).toBe(false);
  });

  it('posts a new board when the old message was deleted, but not on any other error', async () => {
    const db = world();
    const d = discord();
    await refreshBoard(d.client, db, 'hub');
    d.messages.clear(); // someone deleted it
    db.prepare('UPDATE transit_routes SET next_departure_at = ? WHERE id = ?').run(T0 + 10 * MIN, 'hub');
    await refreshBoard(d.client, db, 'hub');
    expect(d.send).toHaveBeenCalledTimes(2);
    expect(getStarportBoard(db, 'hub')?.message_id).toBe('m2');

    const flaky = discord({ fetchError: { code: 0 } });
    db.prepare('UPDATE transit_routes SET next_departure_at = ? WHERE id = ?').run(T0 + 15 * MIN, 'hub');
    await refreshBoard(flaky.client, db, 'hub');
    expect(flaky.send).not.toHaveBeenCalled(); // a blip: try again next tick, no duplicate
    expect(getStarportBoard(db, 'hub')?.message_id).toBe('m2');
  });

  it('does nothing where the bot cannot post, or for a starport that is gone', async () => {
    const db = world();
    const d = discord({ sendable: false });
    await refreshBoard(d.client, db, 'hub');
    await refreshBoard(d.client, db, 'nowhere');
    expect(d.send).not.toHaveBeenCalled();
    expect(getStarportBoard(db, 'hub')).toBeUndefined();
  });
});

describe('removeBoard', () => {
  it('deletes the board message and its record', async () => {
    const db = world();
    const d = discord();
    await refreshBoard(d.client, db, 'hub');
    await removeBoard(d.client, db, 'hub');
    expect(d.messages.get('m1')!.delete).toHaveBeenCalled();
    expect(getStarportBoard(db, 'hub')).toBeUndefined();
  });
});

describe('handleSeatButton', () => {
  function click(db: Database.Database, routeId: string) {
    const reply = vi.fn(async () => {});
    const interaction = { customId: `${SEAT_PREFIX}${routeId}`, guildId: 'g1', user: { id: 'u1' }, reply };
    return { interaction: interaction as unknown as ButtonInteraction, reply };
  }

  it('books and gives up a seat, replying privately', async () => {
    const db = world();
    db.prepare("UPDATE transit_routes SET dest_location_id = 'dock' WHERE id = 'hub'").run();
    createFlight(db, { route_id: 'hub', kind: 'scheduled', phase: 'boarding', depart_at: T0 + 5 * MIN, arrive_at: T0 + 6 * MIN });
    const c = click(db, 'hub');
    await handleSeatButton(c.interaction, db, T0);
    expect(c.reply).toHaveBeenCalledWith({ content: expect.stringMatching(/^Seat booked to \*\*Vael Dock\*\*/), flags: 64, allowedMentions: { parse: [] } });
    expect(listPassengers(db, 'hub')).toEqual(['u1']);
    const again = click(db, 'hub');
    await handleSeatButton(again.interaction, db, T0);
    expect(again.reply).toHaveBeenCalledWith({ content: 'Seat given up.', flags: 64, allowedMentions: { parse: [] } });
  });
});
