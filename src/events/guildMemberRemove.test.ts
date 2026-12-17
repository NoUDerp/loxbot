import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { addPassenger, createFlight, listPassengers } from '../db/repositories/flights.js';
import { getBooking, setBooking } from '../db/repositories/shuttleBookings.js';
import { createRoute } from '../db/repositories/transitRoutes.js';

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
});
