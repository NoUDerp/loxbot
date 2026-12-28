import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { addPassenger, createFlight, listPassengers } from '../db/repositories/flights.js';
import { getBooking, setBooking } from '../db/repositories/shuttleBookings.js';
import { createRoute } from '../db/repositories/transitRoutes.js';
import { addFamiliarity, getFamiliarity } from '../world/familiarity.js';
import { newestSceneRows, recordSceneLine } from '../db/repositories/sceneLines.js';

const db = new Database(':memory:');
applySchema(db);
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
vi.mock('../discord/presenceDisplay.js', () => ({ refreshPresence: async () => {} }));
const guildMemberRemove = (await import('./guildMemberRemove.js')).default;

describe('a player leaving the server', () => {
  it('gives up a seat booked ahead and a seat on a shuttle still boarding: a character made on rejoining is not flown off (review, 2026-12-17)', async () => {
    const port = { hub_location_id: '', dest_location_id: 'dock', vehicle_channel_id: 'veh', flight_duration: 60, departure_interval: 300, boarding_window: 30, next_departure_at: 1000 };
    createRoute(db, { ...port, id: 'hub', hub_location_id: 'hub' });
    createRoute(db, { ...port, id: 'yard', hub_location_id: 'yard' });
    createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'hub', now: 1 });
    createPlayer(db, { userId: 'u2', characterName: 'Vael', species: 's', locationId: 'hub', now: 1 });
    setBooking(db, 'u1', 'yard', 'dock', 1);
    createFlight(db, { route_id: 'hub', kind: 'scheduled', phase: 'boarding', depart_at: 1000, arrive_at: 1060 });
    addPassenger(db, 'hub', 'u1');
    addPassenger(db, 'hub', 'u2');
    await guildMemberRemove.execute({ id: 'u1', guild: { id: 'g1' }, client: {} });
    expect(getPlayer(db, 'u1')?.state).toBe('retired');
    expect(getBooking(db, 'u1')).toBeUndefined();
    expect(listPassengers(db, 'hub')).toEqual(['u2']);
  });

  it('gives up a seat on a shuttle in flight too: a new character would be landed elsewhere (review)', async () => {
    createPlayer(db, { userId: 'u3', characterName: 'Mira', species: 's', locationId: null, now: 1 });
    createFlight(db, { route_id: 'yard', kind: 'scheduled', phase: 'in_flight', depart_at: 1000, arrive_at: 1060 });
    addPassenger(db, 'yard', 'u3');
    await guildMemberRemove.execute({ id: 'u3', guild: { id: 'g1' }, client: {} });
    expect(listPassengers(db, 'yard')).toEqual([]);
  });

  it('a character made on rejoining is a stranger to everyone, and everyone to it (2026-12-17)', async () => {
    createPlayer(db, { userId: 'k1', characterName: 'Kes', species: 's', locationId: 'hub', now: 1 });
    createPlayer(db, { userId: 'k2', characterName: 'Ori', species: 's', locationId: 'hub', now: 1 });
    createPlayer(db, { userId: 'k3', characterName: 'Nim', species: 's', locationId: 'hub', now: 1 });
    addFamiliarity(db, 'k1', 'k2', 40);
    addFamiliarity(db, 'k2', 'k1', 30);
    addFamiliarity(db, 'k2', 'k3', 20);
    await guildMemberRemove.execute({ id: 'k1', guild: { id: 'g1' }, client: {} });
    expect([getFamiliarity(db, 'k1', 'k2'), getFamiliarity(db, 'k2', 'k1'), getFamiliarity(db, 'k2', 'k3')]).toEqual([0, 0, 20]);
  });

  it("their own lines in the scene go; the narration and others' lines stay (story memory, 2026-12-27)", async () => {
    createPlayer(db, { userId: 'm1', characterName: 'Marrow', species: 's', locationId: 'hub', now: 1 });
    recordSceneLine(db, { channelId: 'hub', messageId: 'l1', text: 'Marrow: Farewell.', at: 1, kind: 'player', authorId: 'm1' });
    recordSceneLine(db, { channelId: 'hub', messageId: 'l2', text: 'Marrow waves.', at: 2 });
    recordSceneLine(db, { channelId: 'hub', messageId: 'l3', text: 'Kes: Bye.', at: 3, kind: 'player', authorId: 'k2' });
    await guildMemberRemove.execute({ id: 'm1', guild: { id: 'g1' }, client: {} });
    expect(newestSceneRows(db, 'hub', 5).map((r) => r.text)).toEqual(['Marrow waves.', 'Kes: Bye.']);
  });
});
