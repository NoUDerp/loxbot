import { describe, expect, it } from 'vitest';
import { addDiscovery } from '../../db/repositories/playerDiscoveries.js';
import { setPlayerLocation } from '../../db/repositories/players.js';
import { createFlight, listPassengers } from '../../db/repositories/flights.js';
import { getBooking } from '../../db/repositories/shuttleBookings.js';
import { createRoute } from '../../db/repositories/transitRoutes.js';
import type { Db, MovementDeps, TransitRouteRow } from '../../types.js';
import { ACTOR, NOW, buildWorld, evalHooks } from '../doEval/world.js';
import { executeDoAction, type RunnableAction } from './execute.js';
import { buildDoScene, sceneText } from './scene.js';
import { doTools, parseDoCall } from './tools.js';

const MIN = 60_000;
const port = (id: string): TransitRouteRow => ({
  id, hub_location_id: id, dest_location_id: '', vehicle_channel_id: `${id}-veh`,
  flight_duration: MIN, departure_interval: 5 * MIN, boarding_window: MIN, next_departure_at: NOW + 5 * MIN, rotation: 0,
});

/** Starports at Landing Port 36 (Retaw) and Abrogate Tavern (Relaah); Kestrel at the first, having been to the second. */
function setup(opts: { third?: boolean; at?: string } = {}) {
  const db = buildWorld();
  createRoute(db, port('landing-port-36'));
  createRoute(db, port('abrogate-tavern'));
  if (opts.third) createRoute(db, port('abrogate-shop')); // sorts first: the next shuttle goes there
  setPlayerLocation(db, ACTOR, opts.at ?? 'landing-port-36');
  addDiscovery(db, ACTOR, 'abrogate-tavern', NOW);
  const movement: MovementDeps = { db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} };
  const run = (name: string, args: Record<string, unknown>) => {
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const action = parseDoCall({ name, args, raw: '' }, scene) as RunnableAction;
    expect(action.kind).not.toBe('invalid');
    return executeDoAction(scene, action, { movement, now: NOW, rng: () => 0.5, ask: { choice: async () => 0, yesNo: async () => true }, hooks: evalHooks() });
  };
  return { db, run };
}
const booking = (db: Db) => getBooking(db, ACTOR);

describe('/do books a shuttle seat (2026-12-17)', () => {
  it('the live case: "book a seat on the shuttle to …" read as a move by vehicle books the seat, privately, instead of a failed move', async () => {
    const { db, run } = setup();
    const out = await run('move', { destination: 'Abrogate Tavern', method: 'vehicle', manner: 'books a seat on the shuttle' });
    expect(out.ok).toBe(true);
    expect(out.narration).toBeUndefined(); // private, like the board's button
    expect(out.privateReply).toMatch(/^Seat booked on the next shuttle to \*\*Abrogate Tavern\*\*: boarding opens <t:\d+:R>, departs at <t:\d+:t>\. Be here when it leaves\. To give it up/);
    expect(booking(db)).toMatchObject({ route_id: 'landing-port-36', dest_location_id: 'abrogate-tavern' });
  });

  it('offers book_shuttle at a starport only, and tells the interpreter where the next shuttle flies', () => {
    const { db } = setup();
    const scene = buildDoScene(db, ACTOR, NOW)!;
    expect(doTools(scene).map((t) => t.name)).toContain('book_shuttle');
    expect(sceneText(scene)).toContain('- Shuttle from this starport: the next one flies to Abrogate Tavern; it serves the other starports in turn (Abrogate Tavern).');
    setPlayerLocation(db, ACTOR, 'main-complex');
    const away = buildDoScene(db, ACTOR, NOW)!;
    expect(doTools(away).map((t) => t.name)).not.toContain('book_shuttle');
    expect(sceneText(away)).not.toContain('Shuttle');
  });

  it('asked twice, it says the seat is yours already: never a toggle', async () => {
    const { db, run } = setup();
    await run('book_shuttle', {});
    const again = await run('book_shuttle', { destination: 'Abrogate Tavern' });
    expect(again).toMatchObject({ ok: true });
    expect(again.privateReply).toMatch(/^You're already booked on the next shuttle to \*\*Abrogate Tavern\*\*/);
    expect(booking(db)?.dest_location_id).toBe('abrogate-tavern');
    expect(sceneText(buildDoScene(db, ACTOR, NOW)!)).toContain('The player has a seat booked on it.');
  });

  it('a starport the next shuttle isn\'t flying to books nothing, and says where it does fly', async () => {
    const { db, run } = setup({ third: true });
    const out = await run('book_shuttle', { destination: 'Abrogate Tavern' });
    expect(out).toEqual({ ok: false, privateReply: 'The next shuttle from here flies to **Abrogate Shop**, not **Abrogate Tavern**, so nothing was booked. Shuttles from here serve the other starports in turn.' });
    expect(booking(db)).toBeUndefined();
    // A move there, the same.
    expect((await run('move', { destination: 'Abrogate Tavern', method: 'walk' })).privateReply).toMatch(/^The next shuttle from here flies to \*\*Abrogate Shop\*\*/);
  });

  it('while a shuttle boards, takes a seat on it; cancel gives it up', async () => {
    const { db, run } = setup();
    db.prepare("UPDATE transit_routes SET dest_location_id = 'abrogate-tavern' WHERE id = 'landing-port-36'").run();
    createFlight(db, { route_id: 'landing-port-36', kind: 'scheduled', phase: 'boarding', depart_at: NOW + 2 * MIN, arrive_at: NOW + 3 * MIN });
    const out = await run('book_shuttle', {});
    expect(out.privateReply).toMatch(/^Seat booked to \*\*Abrogate Tavern\*\*, departing <t:\d+:R>\./);
    expect(listPassengers(db, 'landing-port-36')).toEqual([ACTOR]);
    expect(sceneText(buildDoScene(db, ACTOR, NOW)!)).toContain('flies to Abrogate Tavern (boarding now); it serves the other starports in turn (Abrogate Tavern). The player has a seat on it.');
    expect(await run('book_shuttle', { cancel: true })).toEqual({ ok: true, privateReply: 'Seat given up.' });
    expect(listPassengers(db, 'landing-port-36')).toEqual([]);
    expect(await run('book_shuttle', { cancel: true })).toEqual({ ok: false, privateReply: 'You have no shuttle seat to give up.' });
  });

  it('a booking ahead is cancelled the same way', async () => {
    const { db, run } = setup();
    await run('book_shuttle', {});
    expect(await run('book_shuttle', { cancel: true })).toEqual({ ok: true, privateReply: 'Booking cancelled.' });
    expect(booking(db)).toBeUndefined();
  });

  it('away from a starport, a move to another planet says where shuttles leave from', async () => {
    const { run } = setup({ at: 'main-complex' });
    const out = await run('move', { destination: 'Abrogate Tavern' });
    expect(out.ok).toBe(false);
    expect(out.privateReply).toMatch(/^Cannot move: .*\. To reach another planet, take a shuttle from Landing Port 36\.$/);
  });

  it('a starport not on the list is no booking', () => {
    const { db } = setup();
    const scene = buildDoScene(db, ACTOR, NOW)!;
    expect(parseDoCall({ name: 'book_shuttle', args: { destination: 'Nowhere Port' }, raw: '' }, scene)).toEqual({ kind: 'invalid', reason: 'unknown starport' });
  });
});
