import { describe, expect, it } from 'vitest';
import { setBiomeResource } from '../../db/repositories/biomeResources.js';
import { defineItem } from '../../db/repositories/itemDefs.js';
import { setRespawnLocationId } from '../../db/repositories/config.js';
import { setConsumableEffect } from '../../db/repositories/mood.js';
import { addDiscovery } from '../../db/repositories/playerDiscoveries.js';
import { getPlayer, setPlayerLocation } from '../../db/repositories/players.js';
import type { Db, MovementDeps } from '../../types.js';
import { giveItem, holderContents } from '../../world/inventory.js';
import { ACTOR, NOW, buildWorld, evalHooks } from '../doEval/world.js';
import { upsertLocation } from '../../db/repositories/locations.js';
import { inventoryText, mapParts, weatherSummary } from '../../world/playerInfo.js';
import { executeDoAction, type DoAsk, type RunnableAction } from './execute.js';
import { buildDoScene } from './scene.js';
import { parseDoCall } from './tools.js';

const ASK: DoAsk = { choice: async () => 0, yesNo: async () => true };

function setup(at = 'main-complex') {
  const db = buildWorld();
  setPlayerLocation(db, ACTOR, at);
  defineItem(db, { id: 'water-flask', name: 'Water Flask', description: '', rarity: 'common', value: 2, kind: 'consumable', is_unique: 0, max_stack: 0 });
  setConsumableEffect(db, 'water-flask', { d_happiness: 1, d_energy: 2, d_comfort: 0, d_sociability: 0 });
  giveItem(db, { type: 'player', id: ACTOR }, 'water-flask', 2, NOW);
  const announced: string[] = [];
  const movement: MovementDeps = {
    db, now: () => NOW,
    grantView: async () => {}, revokeView: async () => {},
    announce: async (_c, m) => { announced.push(m); },
    schedule: () => {}, cancel: () => {},
  };
  return { db, announced, run: (name: string, args: Record<string, unknown>, rolls: number[] = []) => {
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const action = parseDoCall({ name, args, raw: '' }, scene) as RunnableAction;
    expect(action.kind).not.toBe('invalid');
    return executeDoAction(scene, action, { movement, now: NOW, rng: () => rolls.shift() ?? 0.5, ask: ASK, hooks: evalHooks() });
  } };
}
const carried = (db: Db, itemId: string) => holderContents(db, { type: 'player', id: ACTOR }).stacks.find((s) => s.itemId === itemId)?.quantity ?? 0;

describe('executeDoAction', () => {
  it('moves through the movement system, which posts its own lines', async () => {
    const { db, run } = setup();
    const out = await run('move', { destination: 'Refinery' });
    expect(out.ok).toBe(true);
    expect(out.narration).toBeUndefined();
    expect(out.privateReply).toMatch(/Refinery/);
    const p = getPlayer(db, ACTOR)!;
    expect(p.current_location_id === 'refinery' || p.state === 'travelling' || p.transit_to === 'refinery').toBe(true);
  });

  it('narrates a move the game refuses, in the world\'s terms, and stays put', async () => {
    const { db, run } = setup();
    addDiscovery(db, ACTOR, 'abrogate-tavern', NOW);
    const out = await run('move', { destination: 'Abrogate Tavern' });
    expect(out.ok).toBe(false);
    expect(out.narration?.keep).toEqual(['Kestrel', 'Abrogate Tavern']);
    // Where they are goes unnamed: the line is posted in its channel (2026-12-17).
    expect(out.narration?.facts).toEqual(['Kestrel tries to set off for Abrogate Tavern but cannot go.', expect.stringMatching(/^Why: /), 'Kestrel stays put.']);
    expect(out.fallbackLine).toContain('Abrogate Tavern');
    expect(getPlayer(db, ACTOR)!.current_location_id).toBe('main-complex');
  });

  it('drops and picks up through the inventory, narrating each', async () => {
    const { db, run } = setup();
    const dropped = await run('drop', { item: 'Ferrite Ore', quantity: 3 });
    expect(dropped).toMatchObject({ ok: true, privateReply: 'Dropped 3× Ferrite Ore.' });
    expect(dropped.narration?.facts).toEqual(['Kestrel drops 3× Ferrite Ore on the ground.']);
    expect(carried(db, 'ferrite-ore')).toBe(1);
    const picked = await run('pick_up', { item: 'Ferrite Ore', quantity: 2 });
    expect(picked.ok).toBe(true);
    expect(picked.narration?.facts).toEqual(['Kestrel picks up 2× Ferrite Ore from the ground.']);
    expect(carried(db, 'ferrite-ore')).toBe(3);
  });

  it('eats or drinks with the mood change shown privately', async () => {
    const { db, run } = setup();
    const out = await run('consume', { item: 'Water Flask', verb: 'drink' });
    expect(out.ok).toBe(true);
    expect(out.narration?.facts).toEqual(['Kestrel drinks a Water Flask.']);
    expect(out.privateReply).toContain('😊+1');
    expect(carried(db, 'water-flask')).toBe(1);
  });

  it('hunts: a win lists the loot as code-written subtext; an escape says so', async () => {
    const won = await setup('abrogate-mine').run('hunt', { creature: 'Rock Mite' }, [0, 0]);
    expect(won.ok).toBe(true);
    expect(won.subtext).toMatch(/^Victory · Loot: .*1× Glow Gland.*\.$/);
    expect(won.privateReply).toContain('You best the Rock Mite!');
    expect(won.narration?.keep).toEqual(['Kestrel', 'Rock Mite']);
    expect(won.narration?.facts[0]).toBe('Kestrel hunts a Rock Mite and kills it.');
    const escaped = await setup('abrogate-mine').run('hunt', { creature: 'Rock Mite' }, [0.99, 0.99]);
    expect(escaped.subtext).toBe('Defeated · escaped with their life.');
    expect(escaped.narration?.facts).toEqual(['Kestrel hunts a Rock Mite, loses the fight, and barely escapes alive.']);
  });

  it('a death posts the 💀 line instead of a narration', async () => {
    const { db, announced, run } = setup('abrogate-mine');
    setRespawnLocationId(db, 'main-complex');
    const out = await run('hunt', { creature: 'Rock Mite' }, [0.99, 0]);
    expect(out.narration).toBeUndefined();
    expect(announced).toContain(`💀 <@${ACTOR}> is slain by Rock Mite. Their corpse remains.`);
    expect(getPlayer(db, ACTOR)!.current_location_id).not.toBe('abrogate-mine');
  });

  it('starts a harvest, and looks around privately without the AI', async () => {
    const { db, run } = setup('abrogate-mine');
    setBiomeResource(db, { biome: 'tunnels', item_id: 'ferrite-ore', method: 'mine', max_amount: 50, regen_rate: 1, extraction_rate: 5, session_seconds: 300 });
    const mined = await run('mine', { resource: 'Ferrite Ore' });
    expect(mined).toMatchObject({ ok: true });
    expect(mined.privateReply).toContain('~5 min');
    expect(mined.narration?.facts).toEqual(['Kestrel starts mining Ferrite Ore. It will take a while.']);
    const look = await run('look', {});
    expect(look.narration).toBeUndefined();
    expect(look.privateReply).toContain('**Abrogate Mine**');
    expect(look.privateReply).toContain('Creatures: Rock Mite');
  });

  it('revalidates: an item gone since the scene was built is refused, privately', async () => {
    const { db } = setup();
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const action = parseDoCall({ name: 'drop', args: { item: 'Water Flask', quantity: 2 }, raw: '' }, scene) as RunnableAction;
    db.prepare("DELETE FROM inventory_stacks WHERE holder_id = ? AND item_id = 'water-flask'").run(ACTOR);
    const movement = { db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} };
    const out = await executeDoAction(scene, action, { movement, now: NOW, rng: () => 0.5, ask: ASK, hooks: evalHooks() });
    expect(out.ok).toBe(false);
    expect(out.narration).toBeUndefined();
    expect(out.privateReply).toMatch(/^Cannot drop: /);
  });

  it('narrates roleplay as having no game effect', async () => {
    const out = await setup().run('roleplay', { summary: 'waves at Vael.' });
    expect(out.narration?.facts).toEqual(['Kestrel waves at Vael.', 'This is roleplay: nothing changes in the game.']);
    expect(out.privateReply).toBe(''); // the posted line says it all: no "Done." (2026-12-17)
  });

  it('check (2026-12-18): the commands\' own private text, never narrated', async () => {
    const { db, run } = setup();
    const inv = await run('check', { what: 'inventory' });
    expect(inv).toEqual({ ok: true, privateReply: inventoryText(db, ACTOR) });
    expect(inv.privateReply).toContain('Water Flask ×2');
    expect(await run('check', { what: 'credits' })).toEqual({ ok: true, privateReply: '💳 You have 120 credits.' });
    expect(await run('check', { what: 'weather' })).toEqual({ ok: true, privateReply: weatherSummary(db, ACTOR).message });
    expect(await run('check', { what: 'wanted' })).toEqual({ ok: true, privateReply: 'No one is currently wanted.' });
    const map = await run('check', { what: 'map' });
    expect(map).toEqual({ ok: true, privateReply: mapParts(db, ACTOR, NOW)[0] });
    expect(map.privateReply).toContain('Main Complex');
  });

  it('check: a map too long for one message comes in parts, the rest as more', async () => {
    const { db, run } = setup();
    // Many places found: the map outgrows one message.
    // The map lists the places' channel names.
    for (let i = 0; i < 120; i++) {
      upsertLocation(db, { id: `far-${i}`, planet: 'retaw', place: `a-rather-distant-outpost-${i}`, name: `Outpost ${i}`, now: 0 });
      addDiscovery(db, ACTOR, `far-${i}`, NOW);
    }
    const parts = mapParts(db, ACTOR, NOW);
    expect(parts.length).toBeGreaterThan(1);
    expect(await run('check', { what: 'map' })).toEqual({ ok: true, privateReply: parts[0], more: parts.slice(1) });
  });
});
