import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, getPlayer, retirePlayer, setImprisoned, setPlayerLocation } from '../db/repositories/players.js';
import { listBookings, setBooking } from '../db/repositories/shuttleBookings.js';
import { setBiomeResource } from '../db/repositories/biomeResources.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { setLocationBiome, upsertLocation } from '../db/repositories/locations.js';
import { getSession, insertSession } from '../db/repositories/miningSessions.js';
import { startSession } from './mining.js';
import { markWanted } from './law.js';
import { createRoute, getRoute } from '../db/repositories/transitRoutes.js';
import { addPassenger, createFlight, getFlight, listPassengers } from '../db/repositories/flights.js';
import { toggleSeat } from './departures.js';
import type { TransitDeps, TransitRouteRow } from '../types.js';
import { boardFlight, reconcileTransit, tickTransit } from './transit.js';

// Two starports; the hub's shuttle rotates to the only other starport ("dest").
const hub: TransitRouteRow = {
  id: 'hub', hub_location_id: 'hub', dest_location_id: '', vehicle_channel_id: 'veh',
  flight_duration: 60, departure_interval: 300, boarding_window: 30, next_departure_at: 1000,
};
const dest: TransitRouteRow = {
  id: 'dest', hub_location_id: 'dest', dest_location_id: '', vehicle_channel_id: 'veh2',
  flight_duration: 60, departure_interval: 300, boarding_window: 30, next_departure_at: 9_000_000, // far future: stays idle
};

function makeDeps(now: number): TransitDeps & { calls: string[] } {
  const db = new Database(':memory:');
  applySchema(db);
  createRoute(db, hub);
  createRoute(db, dest);
  createPlayer(db, { userId: 'u1', characterName: 'Lox', species: 's', locationId: 'hub', now: 1 });
  const calls: string[] = [];
  let current = now;
  return {
    db, calls,
    now: () => current,
    grantView: vi.fn(async (u, c) => void calls.push(`grant:${u}:${c}`)),
    revokeView: vi.fn(async (u, c) => void calls.push(`revoke:${u}:${c}`)),
    announce: vi.fn(async (c, m, extras?: { summary?: string }) => void calls.push(`announce:${c}:${m}${extras?.summary ? ` [${extras.summary}]` : ''}`)),
    _set: (t: number) => { current = t; },
  } as never;
}

describe('tickTransit (starports)', () => {
  it('opens a boarding shuttle to the next starport within the window', async () => {
    const deps = makeDeps(1000 - 30); // boarding opens at 970
    await tickTransit(deps);
    expect(getFlight(deps.db, 'hub')?.phase).toBe('boarding');
    expect(getRoute(deps.db, 'hub')?.dest_location_id).toBe('dest'); // rotation picked the other starport
  });

  it('opens boarding quietly (no post; the board shows it) and refreshes every starport\'s board each tick', async () => {
    const deps = makeDeps(1000 - 30);
    const boards: string[] = [];
    deps.refreshBoard = vi.fn(async (id: string) => void boards.push(id));
    await tickTransit(deps);
    expect(deps.calls).toEqual([]); // no announce, no message of any kind
    expect(boards.sort()).toEqual(['dest', 'hub']);
  });

  describe('a harvest at the starport (2026-12-21)', () => {
    function starport(now: number) {
      const deps = makeDeps(now);
      const { db } = deps;
      for (const id of ['hub', 'elsewhere']) {
        upsertLocation(db, { id, planet: 'P', place: id, name: id, now: 0 });
        setLocationBiome(db, id, 'forest');
      }
      defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
      setBiomeResource(db, { biome: 'forest', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 60_000, session_seconds: 600 }); // one a ms
      return deps as typeof deps & { _set(t: number): void };
    }
    it('started after boarding: it ends as the shuttle leaves, and the haul goes along', async () => {
      const deps = starport(970);
      await tickTransit(deps);
      expect(boardFlight(deps.db, 'u1', 'hub', 970).ok).toBe(true);
      expect(startSession(deps.db, 'u1', 'gather', 'wood', 980).ok).toBe(true);
      createPlayer(deps.db, { userId: 'u2', characterName: 'Mara', species: 's', locationId: 'hub', now: 1 }); // stays behind
      insertSession(deps.db, { player_id: 'u2', location_id: 'hub', item_id: 'wood', method: 'gather', started_at: 980, ends_at: 9_000_000, accrued: 0 });
      deps._set(1000);
      await tickTransit(deps);
      expect(getFlight(deps.db, 'hub')?.phase).toBe('in_flight');
      expect(getSession(deps.db, 'u1')).toBeUndefined();
      expect(getStack(deps.db, 'player', 'u1', 'wood')?.quantity).toBe(10); // 20 ms, shared by two
      expect(getSession(deps.db, 'u2')).toBeTruthy();
    });
    it('a passenger who wandered off and missed it keeps the harvest they started there', async () => {
      const deps = starport(970);
      await tickTransit(deps);
      expect(boardFlight(deps.db, 'u1', 'hub', 970).ok).toBe(true);
      setPlayerLocation(deps.db, 'u1', 'elsewhere');
      expect(startSession(deps.db, 'u1', 'gather', 'wood', 980).ok).toBe(true);
      deps._set(1000);
      await tickTransit(deps);
      expect(getSession(deps.db, 'u1')).toBeTruthy();
    });
    it('a seat booked ahead ends it as boarding opens', async () => {
      const deps = starport(960);
      setBooking(deps.db, 'u1', 'hub', 'dest', 960);
      expect(startSession(deps.db, 'u1', 'gather', 'wood', 960).ok).toBe(true);
      deps._set(970);
      await tickTransit(deps);
      expect(listPassengers(deps.db, 'hub')).toEqual(['u1']);
      expect(getSession(deps.db, 'u1')).toBeUndefined();
      expect(getStack(deps.db, 'player', 'u1', 'wood')?.quantity).toBe(10);
    });
  });

  it('departs boarded hub players into the vehicle and advances the schedule', async () => {
    const deps = makeDeps(970);
    await tickTransit(deps);                          // boarding opens (dest = "dest")
    boardFlight(deps.db, 'u1', 'hub', 1000);          // u1 boards
    (deps as never as { _set: (t: number) => void })._set(1000);
    await tickTransit(deps);
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBeNull();
    expect(getFlight(deps.db, 'hub')?.phase).toBe('in_flight');
    expect(deps.calls).toContain('revoke:u1:hub');
    expect(deps.calls).toContain('grant:u1:veh');
    expect(getRoute(deps.db, 'hub')?.next_departure_at).toBe(1300);
    expect(deps.calls.some((c) => /^announce:veh:Departing — arriving in \d+s\. \[🚀 Shuttle → .* · lands in .+\]$/.test(c))).toBe(true);
    expect(deps.calls.some((c) => /^announce:hub:The shuttle to .* departs\. \[🚀 Shuttle → .* · \d+ aboard\]$/.test(c))).toBe(true);
  });

  it('drops a manifested player who left the hub before departure', async () => {
    const deps = makeDeps(970);
    await tickTransit(deps);
    boardFlight(deps.db, 'u1', 'hub', 1000);
    setPlayerLocation(deps.db, 'u1', 'elsewhere');
    (deps as never as { _set: (t: number) => void })._set(1000);
    await tickTransit(deps);
    expect(listPassengers(deps.db, 'hub')).toEqual([]);
  });

  it('is a silent no-op when nobody boarded (still advances schedule, clears flight)', async () => {
    const deps = makeDeps(970);
    await tickTransit(deps);
    (deps as never as { _set: (t: number) => void })._set(1000);
    await tickTransit(deps);
    expect(getFlight(deps.db, 'hub')).toBeUndefined();
    expect(getRoute(deps.db, 'hub')?.next_departure_at).toBe(1300);
    expect(deps.calls.some((c) => c.startsWith('announce:veh:'))).toBe(false);
  });

  it("the shuttle's departure line shows the destination as typed (sixth review, 2026-12-31)", async () => {
    const deps = makeDeps(970);
    upsertLocation(deps.db, { id: 'dest', planet: 'P', place: 'dest', name: 'De*st', now: 0 });
    await tickTransit(deps);
    boardFlight(deps.db, 'u1', 'hub', 1000);
    (deps as never as { _set: (t: number) => void })._set(1000);
    await tickTransit(deps);
    expect(deps.calls.some((c) => c.startsWith('announce:hub:The shuttle to De\\*st departs.'))).toBe(true);
  });

  it("the shuttle's arrival line escapes passengers' names, so none shows as formatting (2026-12-21)", async () => {
    const deps = makeDeps(970);
    deps.db.prepare("UPDATE players SET character_name = '*Kes_' WHERE user_id = 'u1'").run();
    await tickTransit(deps);
    boardFlight(deps.db, 'u1', 'hub', 1000);
    (deps as never as { _set: (t: number) => void })._set(1000);
    await tickTransit(deps);
    (deps as never as { _set: (t: number) => void })._set(1060);
    await tickTransit(deps);
    expect(deps.calls).toContain('announce:dest:A shuttle arrives, carrying \\*Kes\\_. [🛬 Shuttle from another starport · \\*Kes\\_]');
  });

  it('arrives passengers at the destination starport and revokes the vehicle', async () => {
    const deps = makeDeps(970);
    await tickTransit(deps);
    boardFlight(deps.db, 'u1', 'hub', 1000);
    (deps as never as { _set: (t: number) => void })._set(1000);
    await tickTransit(deps);             // depart
    (deps as never as { _set: (t: number) => void })._set(1060); // arrive_at
    await tickTransit(deps);             // arrive
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBe('dest');
    expect(getFlight(deps.db, 'hub')).toBeUndefined();
    expect(deps.calls).toContain('grant:u1:dest');
    expect(deps.calls).toContain('revoke:u1:veh');
    expect(deps.calls).toContain('announce:dest:A shuttle arrives, carrying Lox. [🛬 Shuttle from another starport · Lox]');
    // Landing counts as standing there: discovered.
    expect(deps.db.prepare("SELECT 1 FROM player_discoveries WHERE user_id = 'u1' AND location_id = 'dest'").get()).toBeTruthy();
  });

  it('refreshes every board on startup too', async () => {
    const deps = makeDeps(1000 - 30);
    const boards: string[] = [];
    deps.refreshBoard = vi.fn(async (id: string) => void boards.push(id));
    await reconcileTransit(deps);
    expect(boards.sort()).toEqual(['dest', 'hub']);
  });

  it('moves seats booked ahead onto the shuttle when it starts boarding (not a wanted or gone character), then flies the ones present', async () => {
    const deps = makeDeps(0) as TransitDeps & { calls: string[]; _set(t: number): void };
    createPlayer(deps.db, { userId: 'u2', characterName: 'Vael', species: 's', locationId: 'hub', now: 1 });
    createPlayer(deps.db, { userId: 'u3', characterName: 'Mira', species: 's', locationId: 'hub', now: 1 });
    createPlayer(deps.db, { userId: 'u4', characterName: 'Kes', species: 's', locationId: 'far', now: 1 });
    createPlayer(deps.db, { userId: 'u5', characterName: 'Oru', species: 's', locationId: 'hub', now: 1 });
    createPlayer(deps.db, { userId: 'u6', characterName: 'Tam', species: 's', locationId: 'hub', now: 1 });
    for (const u of ['u1', 'u2', 'u3', 'u4', 'u5', 'u6']) setBooking(deps.db, u, 'hub', 'dest', 0);
    setImprisoned(deps.db, 'u5', true, 'theft');
    // u6 is aboard another shuttle somehow: one seat at a time.
    createFlight(deps.db, { route_id: 'dest', kind: 'scheduled', phase: 'boarding', depart_at: 9_000_000, arrive_at: 9_000_060 });
    addPassenger(deps.db, 'dest', 'u6');
    markWanted(deps.db, { userId: 'u2', crime: 'theft', finable: 1, fine: 10, victimId: null }, 0);
    retirePlayer(deps.db, 'u3');
    deps._set(1000 - 30);
    await tickTransit(deps); // boarding opens
    expect(listPassengers(deps.db, 'hub').sort()).toEqual(['u1', 'u4']); // u4 is elsewhere for now: dropped at departure unless back
    expect(listBookings(deps.db, 'hub')).toEqual([]);
    deps._set(1000);
    await tickTransit(deps); // departs
    expect(listPassengers(deps.db, 'hub')).toEqual(['u1']);
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBeNull();
  });

  it('a booking flies only where the player was told: if a starport was added and the rotation moved, it is dropped (review, 2026-12-17)', async () => {
    const deps = makeDeps(0) as TransitDeps & { calls: string[]; _set(t: number): void };
    setBooking(deps.db, 'u1', 'hub', 'dest', 0); // "the next shuttle to dest"
    createRoute(deps.db, { ...dest, id: 'aaa', hub_location_id: 'aaa', vehicle_channel_id: 'veh3' }); // sorts first: the rotation now picks it
    deps._set(1000 - 30);
    await tickTransit(deps);
    expect(getRoute(deps.db, 'hub')?.dest_location_id).toBe('aaa');
    expect(listPassengers(deps.db, 'hub')).toEqual([]);
    expect(listBookings(deps.db, 'hub')).toEqual([]);
  });

  it('a booking made before bookings named a destination still flies (null: the next shuttle)', async () => {
    const deps = makeDeps(0) as TransitDeps & { calls: string[]; _set(t: number): void };
    deps.db.prepare("INSERT INTO shuttle_bookings (user_id, route_id, booked_at) VALUES ('u1', 'hub', 0)").run();
    deps._set(1000 - 30);
    await tickTransit(deps);
    expect(listPassengers(deps.db, 'hub')).toEqual(['u1']);
  });

  it('with nowhere left to fly, bookings go: the greyed-out board could not cancel them (review, 2026-12-17)', async () => {
    const deps = makeDeps(0) as TransitDeps & { calls: string[]; _set(t: number): void };
    setBooking(deps.db, 'u1', 'hub', 'dest', 0);
    deps.db.prepare("DELETE FROM transit_routes WHERE id = 'dest'").run();
    deps._set(1000 - 30);
    await tickTransit(deps);
    expect(getFlight(deps.db, 'hub')).toBeUndefined();
    expect(listBookings(deps.db, 'hub')).toEqual([]);
  });

  it('the shuttle is in flight before departure waits on Discord: a press meanwhile finds nothing boarding (review, 2026-12-17)', async () => {
    const deps = makeDeps(970) as TransitDeps & { calls: string[]; _set(t: number): void };
    createPlayer(deps.db, { userId: 'u2', characterName: 'Vael', species: 's', locationId: 'hub', now: 1 });
    await tickTransit(deps);
    boardFlight(deps.db, 'u1', 'hub', 1000);
    const pressed: string[] = [];
    deps.revokeView = vi.fn(async () => {
      pressed.push(toggleSeat(deps.db, 'u2', 'hub', 1000).message); // someone presses mid-departure
      pressed.push(toggleSeat(deps.db, 'u1', 'hub', 1000).message); // or a passenger tries to get off
    });
    deps._set(1000);
    await tickTransit(deps);
    expect(listPassengers(deps.db, 'hub')).toEqual(['u1']);
    expect(pressed[1]).toBe("You're aboard a shuttle already.");
    expect(pressed[0]).not.toMatch(/^Seat booked to/); // not a seat on the shuttle that's leaving
    (deps as never as { _set: (t: number) => void })._set(1060);
    await tickTransit(deps);
    expect(getPlayer(deps.db, 'u2')?.current_location_id).toBe('hub'); // u2 wasn't flown off
    expect(getPlayer(deps.db, 'u1')?.current_location_id).toBe('dest');
  });
});
