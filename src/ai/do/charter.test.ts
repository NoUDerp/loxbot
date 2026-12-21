/** Flying one's own ship through `/do` (2026-12-18), as /charter does. */
import { describe, expect, it } from 'vitest';
import { weightOf } from '../../world/carry.js';
import { setBiomeResource } from '../../db/repositories/biomeResources.js';
import { setFuelItemId, setCarryLimitKg } from '../../db/repositories/config.js';
import { defineItem } from '../../db/repositories/itemDefs.js';
import { createInstance } from '../../db/repositories/itemInstances.js';
import { getStack } from '../../db/repositories/inventoryStacks.js';
import { setLocationBiome } from '../../db/repositories/locations.js';
import { setPlayerLocation } from '../../db/repositories/players.js';
import { setShipSpec } from '../../db/repositories/shipSpecs.js';
import { createRoute, setRouteCharterFuelCost } from '../../db/repositories/transitRoutes.js';
import { getTransit } from '../../db/repositories/transits.js';
import { listAudit } from '../../db/repositories/aiAudit.js';
import type { Db, MovementDeps, TransitRouteRow } from '../../types.js';
import { giveItem } from '../../world/inventory.js';
import { startSession } from '../../world/mining.js';
import { ACTOR, NOW, buildWorld, evalHooks } from '../doEval/world.js';
import type { Completer, SafetyClassifier } from '../llmClient.js';
import { executeDoAction, type RunnableAction } from './execute.js';
import { confirmRisky } from './risky.js';
import { runDo } from './run.js';
import { buildDoScene, sceneText } from './scene.js';
import { doTools, parseDoCall } from './tools.js';

const MIN = 60_000;
const port = (id: string): TransitRouteRow => ({
  id, hub_location_id: id, dest_location_id: '', vehicle_channel_id: `${id}-veh`,
  flight_duration: 2 * MIN, departure_interval: 5 * MIN, boarding_window: MIN, next_departure_at: NOW + 5 * MIN, rotation: 0,
});

/** Starports at Landing Port 36 and Abrogate Tavern; Kestrel at the first with `ships` Scouts (fuel ×1, speed ×1) and 25 fuel. */
function setup(ships = 1) {
  const db = buildWorld();
  createRoute(db, port('landing-port-36'));
  createRoute(db, port('abrogate-tavern'));
  setRouteCharterFuelCost(db, 'landing-port-36', 10);
  defineItem(db, { id: 'scout', name: 'Scout', description: '', rarity: 'rare', value: 100, kind: 'ship', is_unique: 1 });
  defineItem(db, { id: 'fuel', name: 'Fuel', description: '', rarity: 'common', value: 5, kind: 'fuel', is_unique: 0 });
  setShipSpec(db, { item_id: 'scout', fuel_multiplier: 1, speed_multiplier: 1 });
  setFuelItemId(db, 'fuel');
  const shipIds = Array.from({ length: ships }, () => createInstance(db, 'scout', 'player', ACTOR, '[]'));
  giveItem(db, { type: 'player', id: ACTOR }, 'fuel', 25, 0);
  setPlayerLocation(db, ACTOR, 'landing-port-36');
  const movement: MovementDeps = { db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} };
  const parse = (args: Record<string, unknown>) => parseDoCall({ name: 'charter', args, raw: '' }, buildDoScene(db, ACTOR, NOW)!);
  return { db, shipIds, movement, parse };
}
const fuel = (db: Db) => getStack(db, 'player', ACTOR, 'fuel')?.quantity ?? 0;

describe('/do charter (2026-12-18)', () => {
  it('is offered at a starport to someone with a ship, naming the other starports; the scene says so', () => {
    const { db } = setup();
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const tool = doTools(scene).find((t) => t.name === 'charter')!.parameters as { properties: Record<string, { enum?: string[] }>; required: string[] };
    expect(tool.properties.destination.enum).toEqual(['Abrogate Tavern']);
    expect(tool.properties.ship).toBeUndefined(); // one ship: nothing to choose
    expect(tool.required).toEqual(['destination']);
    expect(sceneText(scene)).toContain("- The player's own ship: Scout (can fly to Abrogate Tavern)");
  });

  it('is not offered without a ship, or away from a starport', () => {
    const none = setup(0);
    expect(buildDoScene(none.db, ACTOR, NOW)!.charter).toBeUndefined();
    expect(doTools(buildDoScene(none.db, ACTOR, NOW)!).map((t) => t.name)).not.toContain('charter');
    const away = setup();
    setPlayerLocation(away.db, ACTOR, 'main-complex');
    expect(doTools(buildDoScene(away.db, ACTOR, NOW)!).map((t) => t.name)).not.toContain('charter');
    expect(sceneText(buildDoScene(away.db, ACTOR, NOW)!)).not.toContain('own ship');
  });

  it('parse: the one ship is taken; with two, a named one (numbered apart) or none yet; an unknown starport or ship is invalid', () => {
    const one = setup();
    expect(one.parse({ destination: 'abrogate tavern' })).toMatchObject({ kind: 'charter', destId: 'abrogate-tavern', destination: 'Abrogate Tavern', ship: { instanceId: one.shipIds[0], label: 'Scout' } });
    expect(one.parse({ destination: 'Refinery' })).toEqual({ kind: 'invalid', reason: 'unknown starport' });
    const two = setup(2);
    const tool = doTools(buildDoScene(two.db, ACTOR, NOW)!).find((t) => t.name === 'charter')!.parameters as { properties: Record<string, { enum?: string[] }> };
    expect(tool.properties.ship.enum).toEqual(['Scout', 'Scout #2']);
    expect(two.parse({ destination: 'Abrogate Tavern' })).toMatchObject({ kind: 'charter', ship: null });
    expect(two.parse({ destination: 'Abrogate Tavern', ship: 'Scout #2' })).toMatchObject({ kind: 'charter', ship: { instanceId: two.shipIds[1] } });
    expect(two.parse({ destination: 'Abrogate Tavern', ship: 'Galleon' })).toEqual({ kind: 'invalid', reason: 'unknown ship' });
  });

  it('asks with the fuel, what they hold and the time', () => {
    const { db, parse } = setup();
    expect(confirmRisky(db, buildDoScene(db, ACTOR, NOW)!, parse({ destination: 'Abrogate Tavern' }) as RunnableAction))
      .toBe('Fly your Scout to Abrogate Tavern? It uses 10 fuel (you have 25) and takes about 2 minutes.');
    setRouteCharterFuelCost(db, 'landing-port-36', 0);
    expect(confirmRisky(db, buildDoScene(db, ACTOR, NOW)!, parse({ destination: 'Abrogate Tavern' }) as RunnableAction))
      .toBe('Fly your Scout to Abrogate Tavern? It uses no fuel and takes about 2 minutes.');
  });

  it("counts the fuel in that ship's hold with what they carry (2026-12-21)", () => {
    const { db, parse } = setup();
    const run = parse({ destination: 'Abrogate Tavern' }) as RunnableAction & { kind: 'charter' };
    giveItem(db, { type: 'ship', id: String(run.ship!.instanceId) }, 'fuel', 7, 0);
    expect(confirmRisky(db, buildDoScene(db, ACTOR, NOW)!, run)).toBe('Fly your Scout to Abrogate Tavern? It uses 10 fuel (you have 32) and takes about 2 minutes.');
  });

  it('ends a harvest at the starport and says what came of it (2026-12-21)', async () => {
    const { db, movement, parse } = setup();
    defineItem(db, { id: 'wood', name: 'Wood', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
    setCarryLimitKg(db, { base: weightOf(db, { type: 'player', id: ACTOR }) / 1000 - 10 + 4, perEnergy: 0 }); // the fuel goes first, then 4 wood fit
    setLocationBiome(db, 'landing-port-36', 'grove');
    setBiomeResource(db, { biome: 'grove', item_id: 'wood', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
    expect(startSession(db, ACTOR, 'gather', 'wood', NOW - 60_000).ok).toBe(true);
    const out = await executeDoAction(buildDoScene(db, ACTOR, NOW)!, parse({ destination: 'Abrogate Tavern' }) as RunnableAction, { movement, now: NOW, rng: () => 0.5, ask: { choice: async () => 0, yesNo: async () => true }, hooks: evalHooks() });
    expect(out.privateReply).toBe('Chartered to Abrogate Tavern — 10 fuel, arriving in ~120s. You stop harvesting and pocket 4. The other 6 are left on the ground.');
  });

  it("flies through the game's charter: the fuel is burned, the trip begins, the player is told as /charter tells them; nothing narrated", async () => {
    const { db, movement, parse } = setup();
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const out = await executeDoAction(scene, parse({ destination: 'Abrogate Tavern' }) as RunnableAction, { movement, now: NOW, rng: () => 0.5, ask: { choice: async () => 0, yesNo: async () => true }, hooks: evalHooks() });
    expect(out).toEqual({ ok: true, privateReply: 'Chartered to Abrogate Tavern — 10 fuel, arriving in ~120s.' });
    expect(fuel(db)).toBe(15);
    expect(getTransit(db, ACTOR)).toMatchObject({ to_id: 'abrogate-tavern', method: 'charter' });
  });

  it("not enough fuel: the game's reason, and nothing burned", async () => {
    const { db, movement, parse } = setup();
    setRouteCharterFuelCost(db, 'landing-port-36', 30);
    const out = await executeDoAction(buildDoScene(db, ACTOR, NOW)!, parse({ destination: 'Abrogate Tavern' }) as RunnableAction, { movement, now: NOW, rng: () => 0.5, ask: { choice: async () => 0, yesNo: async () => true }, hooks: evalHooks() });
    expect(out).toEqual({ ok: false, privateReply: 'Cannot charter: Not enough fuel (need 30).' });
    expect(fuel(db)).toBe(25);
  });

  it('through runDo: with two ships and none named, which ship is asked first, then the fuel; a no flies nothing', async () => {
    const SAFE: SafetyClassifier = { name: 's', complete: (async () => 'SAFE') as Completer };
    const go = async (answer: boolean, pick: number | null) => {
      const { db } = setup(2);
      const asked: string[] = [];
      const executed: RunnableAction[] = [];
      const interpreter = (async () => null) as Completer;
      interpreter.withTools = async () => ({ text: null, calls: [{ name: 'charter', args: { destination: 'Abrogate Tavern' }, raw: '' }], moderated: false });
      const r = await runDo({
        db, scene: buildDoScene(db, ACTOR, NOW)!, now: NOW, text: 'fly my ship to the tavern', voice: 'The Curious',
        interpreter, narrator: (async () => null) as Completer, classifiers: [SAFE],
        ask: { choice: async (q, labels) => { asked.push(`${q} ${labels.join(' | ')}`); return pick; }, yesNo: async (q) => { asked.push(q); return answer; } },
        execute: async (a) => { executed.push(a); return { ok: true, privateReply: 'flown' }; },
        vehicleFare: () => null,
      });
      return { r, asked, executed, audit: JSON.parse(listAudit(db)[0].verdict!) as { action: unknown } };
    };
    const yes = await go(true, 1);
    expect(yes.asked).toEqual(['Which ship? Scout | Scout #2', 'Fly your Scout to Abrogate Tavern? It uses 10 fuel (you have 25) and takes about 2 minutes.']);
    expect(yes.executed).toMatchObject([{ kind: 'charter', ship: { label: 'Scout #2' } }]);
    expect(yes.audit.action).toEqual({ kind: 'charter', destination: 'Abrogate Tavern', ship: null });
    const no = await go(false, 0);
    expect(no.executed).toEqual([]);
    expect(no.r.stage).toBe('declined');
    const silent = await go(true, null);
    expect(silent.asked).toEqual(['Which ship? Scout | Scout #2']);
    expect(silent.executed).toEqual([]);
    expect(silent.r.stage).toBe('timed-out');
  });
});
