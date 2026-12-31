import { describe, expect, it } from 'vitest';
import { getStack } from '../../db/repositories/inventoryStacks.js';
import { weightOf } from '../../world/carry.js';
import { setBiomeResource } from '../../db/repositories/biomeResources.js';
import { defineItem } from '../../db/repositories/itemDefs.js';
import { setRespawnLocationId, setCarryLimitKg } from '../../db/repositories/config.js';
import { setConsumableEffect } from '../../db/repositories/mood.js';
import { addDiscovery } from '../../db/repositories/playerDiscoveries.js';
import { getPlayer, setPlayerLocation } from '../../db/repositories/players.js';
import { upsertEdge } from '../../db/repositories/routes.js';
import type { Db, MovementDeps } from '../../types.js';
import { giveItem, holderContents } from '../../world/inventory.js';
import { startSession } from '../../world/mining.js';
import { ACTOR, NOW, buildWorld, evalHooks } from '../doEval/world.js';
import { setLocationBiome, upsertLocation } from '../../db/repositories/locations.js';
import { createCorpse, deleteCorpse, getCorpse } from '../../db/repositories/corpses.js';
import { setRecipe } from '../../db/repositories/recipes.js';
import { setBiomeEncounter } from '../../db/repositories/biomeEncounters.js';
import { setEncounterLoot } from '../../db/repositories/encounterLoot.js';
import { upsertSpawn } from '../../db/repositories/encounterSpawns.js';
import { setRecipeItem } from '../../db/repositories/recipeItems.js';
import { corpseContents } from '../../world/death.js';
import { inventoryText, mapParts, weatherSummary } from '../../world/playerInfo.js';
import { executeDoAction, type DoAsk, type RunnableAction } from './execute.js';
import { buildDoScene } from './scene.js';
import { parseDoCall } from './tools.js';

const ASK: DoAsk = { choice: async () => 0, yesNo: async () => true };

function setup(at = 'main-complex') {
  const db = buildWorld();
  setPlayerLocation(db, ACTOR, at);
  defineItem(db, { id: 'water-flask', name: 'Water Flask', description: '', rarity: 'common', value: 2, kind: 'consumable', is_unique: 0 });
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

  it('looting all there is of something takes what they can carry; only they read what was left (2026-12-21)', async () => {
    const { db, run } = setup();
    const corpse = createCorpse(db, { location_id: 'main-complex', owner_id: 'doran', died_at: 0 });
    giveItem(db, { type: 'corpse', id: String(corpse) }, 'data-shard', 5, 0);
    setCarryLimitKg(db, { base: weightOf(db, { type: 'player', id: ACTOR }) / 1000 + 2, perEnergy: 0 });
    const out = await run('loot', { remains: 'remains of Doran', item: 'Data Shard', quantity: 5 });
    expect(out.privateReply).toBe("You take 2× Data Shard from the remains of Doran. You can't carry the other 3.");
    expect(out.summary).toContain('2× Data Shard');
    expect(`${out.summary} ${out.fallbackLine} ${out.narration!.facts.join(' ')}`).not.toMatch(/carry|other 3/);
    expect(corpseContents(db, corpse).stacks).toMatchObject([{ itemId: 'data-shard', quantity: 3 }]);
  });

  it('loot with nothing named asks how many, up to what they can carry, and says what stays (review)', async () => {
    const { db } = setup();
    const corpse = createCorpse(db, { location_id: 'main-complex', owner_id: 'doran', died_at: 0 });
    giveItem(db, { type: 'corpse', id: String(corpse) }, 'data-shard', 9, 0);
    setCarryLimitKg(db, { base: weightOf(db, { type: 'player', id: ACTOR }) / 1000 + 2, perEnergy: 0 });
    const here = buildDoScene(db, ACTOR, NOW)!;
    const action = parseDoCall({ name: 'loot', args: { remains: 'remains of Doran' }, raw: '' }, here) as RunnableAction;
    const asked: string[] = [];
    const ask: DoAsk = { choice: async (q, labels) => { asked.push(`${q} ${labels.join(' | ')}`); return labels.length - 1; }, yesNo: async () => true };
    const movement: MovementDeps = { db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} };
    const out = await executeDoAction(here, action, { movement, now: NOW, rng: () => 0.5, ask, hooks: evalHooks() });
    expect(asked).toEqual(['Take what? Data Shard (×9)', 'How many Data Shard? One | As many as you can carry (2)']);
    expect(out.privateReply).toBe("You take 2× Data Shard from the remains of Doran. You can't carry the other 7.");
  });

  it('a move that ends a harvest says what was pocketed, and what could not be carried (2026-12-21)', async () => {
    const { db, run } = setup();
    defineItem(db, { id: 'reed', name: 'Reed', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
    setCarryLimitKg(db, { base: weightOf(db, { type: 'player', id: ACTOR }) / 1000 + 4, perEnergy: 0 });
    setLocationBiome(db, 'main-complex', 'marsh');
    setBiomeResource(db, { biome: 'marsh', item_id: 'reed', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
    expect(startSession(db, ACTOR, 'gather', 'reed', NOW - 60_000).ok).toBe(true);
    const out = await run('move', { destination: 'Refinery' });
    expect(out.privateReply).toBe('You arrive at Refinery. You stop harvesting and pocket 4. The other 6 are left on the ground.');
    expect(carried(db, 'reed')).toBe(4);
  });

  it('a move that takes time says the same, after when they arrive', async () => {
    const { db, run } = setup();
    upsertEdge(db, 'main-complex', 'refinery', { walkSeconds: 30 });
    defineItem(db, { id: 'reed', name: 'Reed', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
    setLocationBiome(db, 'main-complex', 'marsh');
    setBiomeResource(db, { biome: 'marsh', item_id: 'reed', method: 'gather', max_amount: 100, regen_rate: 1, extraction_rate: 10, session_seconds: 600 });
    expect(startSession(db, ACTOR, 'gather', 'reed', NOW - 60_000).ok).toBe(true);
    expect((await run('move', { destination: 'Refinery' })).privateReply).toBe('You set off for Refinery by walk. You will arrive in about 30s. You stop harvesting and pocket 10.');
  });

  it("a ride the player can't pay for: only they learn why, and the fare (2026-12-21)", async () => {
    const { db, run } = setup();
    upsertEdge(db, 'main-complex', 'refinery', { methods: 'walk,vehicle', vehicleSeconds: 10, vehicleFare: 777 });
    const out = await run('move', { destination: 'Refinery', method: 'vehicle' });
    expect(out.ok).toBe(false);
    expect(out.privateReply).toBe('Cannot move: You cannot afford the fare (777).');
    expect(out.narration?.facts).toEqual(['Kestrel tries to set off for Refinery but cannot go.', "Why: the ride doesn't work out.", 'Kestrel stays put.']);
    expect(out.fallbackLine).toBe("*Kestrel can't set off for Refinery.*");
    expect(getPlayer(db, ACTOR)!.current_location_id).toBe('main-complex');
  });

  it('drops and picks up through the inventory, narrating each', async () => {
    const { db, run } = setup();
    const dropped = await run('drop', { item: 'Ferrite Ore', quantity: 3 });
    expect(dropped).toMatchObject({ ok: true, privateReply: 'Dropped 3× Ferrite Ore.' });
    expect(dropped.narration?.facts).toEqual(['Kestrel drops 3× Ferrite Ore on the ground.']);
    expect(dropped.summary).toBe('📦 Kestrel drops 3× Ferrite Ore');
    expect(carried(db, 'ferrite-ore')).toBe(1);
    const picked = await run('pick_up', { item: 'Ferrite Ore', quantity: 2 });
    expect(picked.ok).toBe(true);
    expect(picked.narration?.facts).toEqual(['Kestrel picks up 2× Ferrite Ore from the ground.']);
    expect(picked.summary).toBe('📦 Kestrel picks up 2× Ferrite Ore');
    expect(carried(db, 'ferrite-ore')).toBe(3);
  });

  it('eats or drinks with the mood change shown privately', async () => {
    const { db, run } = setup();
    const out = await run('consume', { item: 'Water Flask', verb: 'drink' });
    expect(out.ok).toBe(true);
    expect(out.narration?.facts).toEqual(['Kestrel drinks a Water Flask.']);
    expect(out.summary).toBe('🥤 Kestrel drinks 1× Water Flask'); // the mood change stays private
    expect(out.privateReply).toContain('😊+1');
    expect(carried(db, 'water-flask')).toBe(1);
  });

  it('hunts: a win lists the loot in the summary; an escape says so', async () => {
    const won = await setup('abrogate-mine').run('hunt', { creature: 'Rock Mite' }, [0, 0]);
    expect(won.ok).toBe(true);
    expect(won.summary).toMatch(/^⚔️ Kestrel defeats a Rock Mite · 🎒 .*1× Glow Gland/);
    expect(won.privateReply).toContain('You best the Rock Mite!');
    expect(won.narration?.keep).toEqual(['Kestrel', 'Rock Mite']);
    expect(won.narration?.facts[0]).toBe('Kestrel hunts a Rock Mite and kills it.');
    const escaped = await setup('abrogate-mine').run('hunt', { creature: 'Rock Mite' }, [0.99, 0.99]);
    expect(escaped.summary).toBe('🩸 Kestrel loses to a Rock Mite · escapes alive');
    expect(escaped.narration?.facts).toEqual(['Kestrel hunts a Rock Mite, loses the fight, and barely escapes alive.']);
  });

  it('a win with loot too heavy to take leaves it on the ground, and says so (2026-12-21)', async () => {
    const { db, run } = setup('abrogate-mine');
    setCarryLimitKg(db, { base: 0, perEnergy: 0 });
    const won = await run('hunt', { creature: 'Rock Mite' }, [0, 0]);
    expect(won.summary).toMatch(/^⚔️ Kestrel defeats a Rock Mite · ⬇️ left on the ground: .*1× Glow Gland/);
    expect(won.privateReply).toMatch(/^You best the Rock Mite! Too heavy to carry, so left on the ground: .*1× Glow Gland.*\.$/);
    expect(won.narration?.facts[1]).toBe('What it left behind is too heavy for Kestrel to carry, and stays on the ground.');
    expect(getStack(db, 'location', 'abrogate-mine', 'glow-gland')?.quantity).toBe(1);
  });

  it('picks up as many as fit of all there are; everyone reads what was taken, only they read the rest (2026-12-21)', async () => {
    const { db, run } = setup();
    giveItem(db, { type: 'location', id: 'main-complex' }, 'ferrite-ore', 9, 0);
    setCarryLimitKg(db, { base: weightOf(db, { type: 'player', id: ACTOR }) / 1000 + 4, perEnergy: 0 });
    const out = await run('pick_up', { item: 'Ferrite Ore', quantity: 9 });
    expect(out.privateReply).toBe("Picked up 4× Ferrite Ore. You can't carry the other 5.");
    expect(out.summary).toBe('📦 Kestrel picks up 4× Ferrite Ore');
    expect(out.narration?.facts).toEqual(['Kestrel picks up 4× Ferrite Ore from the ground.']);
    expect(out.fallbackLine).toBe('*Kestrel picks up 4× Ferrite Ore.*');
  });

  it('a death posts the 💀 line instead of a narration', async () => {
    const { db, announced, run } = setup('abrogate-mine');
    setRespawnLocationId(db, 'main-complex');
    const out = await run('hunt', { creature: 'Rock Mite' }, [0.99, 0]);
    expect(out.narration).toBeUndefined();
    expect(out.summary).toBeUndefined(); // the death line says it
    expect(announced).toContain('*Kestrel is slain by Rock Mite. Their corpse remains.*');
    expect(getPlayer(db, ACTOR)!.current_location_id).not.toBe('abrogate-mine');
  });

  it('starts a harvest, and looks around privately without the AI', async () => {
    const { db, run } = setup('abrogate-mine');
    setBiomeResource(db, { biome: 'tunnels', item_id: 'ferrite-ore', method: 'mine', max_amount: 50, regen_rate: 1, extraction_rate: 5, session_seconds: 300 });
    const mined = await run('mine', { resource: 'Ferrite Ore' });
    expect(mined).toMatchObject({ ok: true });
    expect(mined.privateReply).toContain('~5 min');
    expect(mined.narration?.facts).toEqual(['Kestrel starts mining Ferrite Ore. It will take a while.']);
    expect(mined.summary).toBe('⛏️ Kestrel starts mining Ferrite Ore');
    const look = await run('look', {});
    expect(look.narration).toBeUndefined();
    expect(look.summary).toBeUndefined(); // a look changes nothing
    expect(look).toMatchObject({ publicLine: '👀 Kestrel looks around', quiet: true });
    expect(look.privateReply).toContain('**Abrogate Mine**');
    expect(look.privateReply).toContain('Creatures: Rock Mite');
  });

  it('starting a harvest with no room says where it will go (2026-12-21)', async () => {
    const { db, run } = setup('abrogate-mine');
    setBiomeResource(db, { biome: 'tunnels', item_id: 'ferrite-ore', method: 'mine', max_amount: 50, regen_rate: 1, extraction_rate: 5, session_seconds: 300 });
    setCarryLimitKg(db, { base: 0, perEnergy: 0 });
    const mined = await run('mine', { resource: 'Ferrite Ore' });
    expect(mined.ok).toBe(true);
    expect(mined.privateReply).toMatch(/^Your pack is full, so what you gather will be left on the ground\. /);
    expect(mined.narration?.facts).toEqual(['Kestrel starts mining Ferrite Ore. It will take a while.']); // theirs alone to know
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
    expect(out.summary).toBeUndefined(); // nothing changed in the game
  });

  it('check (2026-12-18): the commands\' own private text, never narrated; the act itself is seen (2026-12-19)', async () => {
    const { db, run } = setup();
    const seen = (line: string) => ({ publicLine: line, quiet: true });
    const inv = await run('check', { what: 'inventory' });
    expect(inv).toEqual({ ok: true, privateReply: inventoryText(db, ACTOR), ...seen('🎒 Kestrel rummages through a pack') });
    expect(inv.privateReply).toContain('Water Flask ×2');
    expect(await run('check', { what: 'credits' })).toEqual({ ok: true, privateReply: '💳 You have 120 credits.', ...seen('💳 Kestrel checks a credit chit') });
    expect(await run('check', { what: 'weather' })).toEqual({ ok: true, privateReply: weatherSummary(db, ACTOR).message, ...seen('🌤️ Kestrel glances at the sky') });
    expect(await run('check', { what: 'wanted' })).toEqual({ ok: true, privateReply: 'No one is currently wanted.', ...seen('📜 Kestrel scans the wanted notices') });
    const map = await run('check', { what: 'map' });
    expect(map).toEqual({ ok: true, privateReply: mapParts(db, ACTOR, NOW)[0], ...seen('🗺️ Kestrel studies a map') });
    expect(map.privateReply).toContain('Main Complex');
    // Within 10 minutes the same check is private only.
    expect(await run('check', { what: 'credits' })).toEqual({ ok: true, privateReply: '💳 You have 120 credits.' });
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
    expect(await run('check', { what: 'map' })).toEqual({ ok: true, privateReply: parts[0], more: parts.slice(1), publicLine: '🗺️ Kestrel studies a map', quiet: true });
  });

  describe('the other commands\' actions (2026-12-18)', () => {
    /** Doran's remains here, holding two Data Shards and a Ration Bar; and a recipe and a ruin. */
    function world(at = 'main-complex') {
      const t = setup(at);
      const corpseId = createCorpse(t.db, { location_id: 'main-complex', owner_id: 'doran', died_at: 0 });
      giveItem(t.db, { type: 'corpse', id: String(corpseId) }, 'data-shard', 2, 0);
      giveItem(t.db, { type: 'corpse', id: String(corpseId) }, 'ration-bar', 1, 0);
      setRecipe(t.db, { id: 'lamp-kit', name: 'Lamp Kit', required_biome: null });
      setRecipeItem(t.db, 'lamp-kit', 'input', 'ferrite-ore', 2);
      setRecipeItem(t.db, 'lamp-kit', 'output', 'hand-lamp', 1);
      setBiomeEncounter(t.db, { id: 'old-vault', biome: 'tunnels', name: 'Old Vault', kind: 'ruin', success_chance: 0.5, death_chance: 0.2, max_spawns: 2, regen_rate: 0 });
      setEncounterLoot(t.db, 'old-vault', 'glow-gland', 1, 1);
      upsertSpawn(t.db, 'abrogate-mine', 'old-vault', 2, 0);
      return { ...t, corpseId };
    }

    it('loot: a named item comes from the remains, narrated with whose they were', async () => {
      const { db, run, corpseId } = world();
      const out = await run('loot', { remains: 'remains of Doran', item: 'Data Shard', quantity: 2, manner: 'quietly' });
      expect(out).toEqual({
        ok: true,
        narration: { facts: ['Kestrel takes 2× Data Shard from the remains of Doran.'], keep: ['Kestrel', 'Doran'] },
        fallbackLine: '*Kestrel takes 2× Data Shard from the remains of Doran.*',
        summary: '🪦 Kestrel takes 2× Data Shard from the remains of Doran',
        privateReply: 'You take 2× Data Shard from the remains of Doran.',
      });
      expect(carried(db, 'data-shard')).toBe(2);
      expect(corpseContents(db, corpseId).stacks.map((x) => x.itemId)).toEqual(['ration-bar']);
    });

    it('loot: no item named, the player picks privately what and how many (as /loot); the empty remains go', async () => {
      const { db, corpseId } = world();
      const asked: string[] = [];
      const scene = buildDoScene(db, ACTOR, NOW)!;
      const action = parseDoCall({ name: 'loot', args: { remains: 'remains of Doran' }, raw: '' }, scene) as RunnableAction;
      const movement: MovementDeps = { db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} };
      const ask: DoAsk = { choice: async (q, labels) => { asked.push(`${q} ${labels.join(' | ')}`); return 1; }, yesNo: async () => true };
      const out = await executeDoAction(scene, action, { movement, now: NOW, rng: () => 0.5, ask, hooks: evalHooks() });
      expect(asked).toEqual(['Take what? Data Shard (×2) | Ration Bar (×1)']);
      expect(out.privateReply).toBe('You take Ration Bar from the remains of Doran.');
      expect(out.summary).toBe('🪦 Kestrel takes 1× Ration Bar from the remains of Doran');
      expect(carried(db, 'ration-bar')).toBe(1);
      // No answer: nothing taken.
      const none: DoAsk = { choice: async () => null, yesNo: async () => true };
      const again = parseDoCall({ name: 'loot', args: { remains: 'remains of Doran' }, raw: '' }, buildDoScene(db, ACTOR, NOW)!) as RunnableAction;
      expect((await executeDoAction(buildDoScene(db, ACTOR, NOW)!, again, { movement, now: NOW, rng: () => 0.5, ask: none, hooks: evalHooks() })).privateReply).toBe('You leave the remains be (no answer).');
      expect(carried(db, 'data-shard')).toBe(0);
      // Two of them: how many is asked too (2026-12-21), and no answer to it takes none.
      const half: DoAsk = { choice: async (q) => (q === 'Take what?' ? 0 : null), yesNo: async () => true };
      expect((await executeDoAction(buildDoScene(db, ACTOR, NOW)!, again, { movement, now: NOW, rng: () => 0.5, ask: half, hooks: evalHooks() })).privateReply).toBe('You leave the remains be (no answer).');
      expect(carried(db, 'data-shard')).toBe(0);
      // Emptied, the remains are gone.
      asked.length = 0;
      const first: DoAsk = { choice: async (q, labels) => { asked.push(`${q} ${labels.join(' | ')}`); return 0; }, yesNo: async () => true };
      await executeDoAction(buildDoScene(db, ACTOR, NOW)!, again, { movement, now: NOW, rng: () => 0.5, ask: first, hooks: evalHooks() });
      expect(asked).toEqual(['Take what? Data Shard (×2)', 'How many Data Shard? One | All (2)']);
      expect(carried(db, 'data-shard')).toBe(1);
      expect(getCorpse(db, corpseId)).toBeDefined();
      await executeDoAction(buildDoScene(db, ACTOR, NOW)!, again, { movement, now: NOW, rng: () => 0.5, ask: first, hooks: evalHooks() });
      expect(getCorpse(db, corpseId)).toBeUndefined();
    });

    it("loot: the player's own remains are theirs, in the narration too", async () => {
      const { db, run } = world();
      const own = createCorpse(db, { location_id: 'main-complex', owner_id: ACTOR, died_at: 0 });
      giveItem(db, { type: 'corpse', id: String(own) }, 'hand-lamp', 1, 0);
      const out = await run('loot', { remains: 'your own remains', item: 'Hand Lamp' });
      expect(out.narration?.facts).toEqual(['Kestrel takes Hand Lamp from their own remains.']);
      expect(out.narration?.keep).toEqual(['Kestrel']); // no one else to name
      expect(out.summary).toBe('🪦 Kestrel takes 1× Hand Lamp from their own remains');
      expect(out.privateReply).toBe('You take Hand Lamp from your own remains.');
    });

    it('loot: remains taken since are refused by the game', async () => {
      const { db, run, corpseId } = world();
      const scene = buildDoScene(db, ACTOR, NOW)!;
      deleteCorpse(db, corpseId);
      const action = parseDoCall({ name: 'loot', args: { remains: 'remains of Doran', item: 'Data Shard' }, raw: '' }, scene) as RunnableAction;
      const movement: MovementDeps = { db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} };
      expect(await executeDoAction(scene, action, { movement, now: NOW, rng: () => 0.5, ask: ASK, hooks: evalHooks() })).toEqual({ ok: false, privateReply: 'Cannot loot: There is no such corpse here.' });
      void run;
    });

    it('craft: spends the inputs, makes the outputs, narrated', async () => {
      const { db, run } = world();
      const out = await run('craft', { recipe: 'Lamp Kit' });
      expect(out).toEqual({
        ok: true,
        narration: { facts: ['Kestrel crafts 1× Hand Lamp from 2× Ferrite Ore.'], keep: ['Kestrel', 'Hand Lamp'] },
        fallbackLine: '*Kestrel crafts 1× Hand Lamp.*',
        summary: '🛠️ Kestrel crafts 1× Hand Lamp · uses 2× Ferrite Ore',
        privateReply: 'You craft 1× Hand Lamp, using 2× Ferrite Ore.',
      });
      expect(carried(db, 'ferrite-ore')).toBe(2);
      expect(carried(db, 'hand-lamp')).toBe(1);
    });

    it("craft: something missing is the game's reason, privately; nothing changes", async () => {
      const { db, run } = world();
      await run('craft', { recipe: 'Lamp Kit' });
      await run('craft', { recipe: 'Lamp Kit' });
      expect(await run('craft', { recipe: 'Lamp Kit' })).toEqual({ ok: false, privateReply: "Cannot craft: You're missing 2× Ferrite Ore." });
      expect(carried(db, 'hand-lamp')).toBe(2);
    });

    it('pillage: a win lists the loot in the summary; an escape says so; the ruin is named with "the"', async () => {
      const won = await world('abrogate-mine').run('pillage', { ruin: 'Old Vault' }, [0, 0]);
      expect(won).toMatchObject({
        ok: true,
        narration: { facts: ['Kestrel raids the Old Vault.', 'Kestrel comes away with what it held (listed separately).'], keep: ['Kestrel', 'Old Vault'] },
        summary: '🏚️ Kestrel raids the Old Vault · 🎒 1× Glow Gland',
        privateReply: 'You raid the Old Vault! Loot: 1× Glow Gland.',
      });
      const escaped = await world('abrogate-mine').run('pillage', { ruin: 'Old Vault' }, [0.99, 0.99]);
      expect(escaped).toMatchObject({ ok: true, narration: { facts: ['Kestrel raids the Old Vault, is driven off, and barely escapes alive.'] }, summary: '🩸 Kestrel is driven off from the Old Vault · escapes alive' });
    });

    it('pillage: loot too heavy to take is left on the ground, and the summary says so (review)', async () => {
      const { db, run } = world('abrogate-mine');
      setCarryLimitKg(db, { base: 0, perEnergy: 0 });
      const won = await run('pillage', { ruin: 'Old Vault' }, [0, 0]);
      expect(won.summary).toBe('🏚️ Kestrel raids the Old Vault · ⬇️ left on the ground: 1× Glow Gland');
      expect(getStack(db, 'location', 'abrogate-mine', 'glow-gland')?.quantity).toBe(1);
    });

    it('pillage: a death is handled as a hunt death, with nothing narrated', async () => {
      const { db, run } = world('abrogate-mine');
      setRespawnLocationId(db, 'main-complex');
      const out = await run('pillage', { ruin: 'Old Vault' }, [0.99, 0]);
      expect(out).toEqual({ ok: true, privateReply: 'You are slain. You awaken at the respawn point — your corpse lies where you fell.' });
      expect(getPlayer(db, ACTOR)?.current_location_id).toBe('main-complex');
    });
  });
});

describe('every game line shows names as typed, escaped where it is written (fifth review, 2026-12-30)', () => {
  const marked = () => {
    const t = setup();
    t.db.prepare("UPDATE players SET character_name = 'Kes_trel' WHERE user_id = ?").run(ACTOR);
    t.db.prepare("UPDATE players SET character_name = 'Do_ran' WHERE user_id = 'doran'").run();
    t.db.prepare("UPDATE item_defs SET name = 'Ferr*ite Ore' WHERE id = 'ferrite-ore'").run();
    t.db.prepare("UPDATE locations SET name = 'Re_finery' WHERE id = 'refinery'").run();
    return t;
  };

  it('a drop, a loot, a failed move and roleplay; what the narrator gets stays as typed', async () => {
    const { db, run } = marked();
    const dropped = await run('drop', { item: 'Ferr*ite Ore', quantity: 2 });
    expect(dropped.fallbackLine).toBe('*Kes\\_trel drops 2× Ferr\\*ite Ore.*');
    expect(dropped.narration).toEqual({ facts: ['Kes_trel drops 2× Ferr*ite Ore on the ground.'], keep: ['Kes_trel', 'Ferr*ite Ore'] });
    const corpse = createCorpse(db, { location_id: 'main-complex', owner_id: 'doran', died_at: 0 });
    giveItem(db, { type: 'corpse', id: String(corpse) }, 'data-shard', 2, 0);
    expect((await run('loot', { remains: 'remains of Do_ran', item: 'Data Shard', quantity: 2 })).fallbackLine)
      .toBe('*Kes\\_trel takes 2× Data Shard from the remains of Do\\_ran.*');
    upsertEdge(db, 'main-complex', 'refinery', { methods: 'walk,vehicle', vehicleSeconds: 10, vehicleFare: 777 });
    expect((await run('move', { destination: 'Re_finery', method: 'vehicle' })).fallbackLine).toBe("*Kes\\_trel can't set off for Re\\_finery.*");
    // A roleplay summary is free text: other names and its own asterisks show as typed.
    expect((await run('roleplay', { summary: 'waves at Do_ran *twice*.' })).fallbackLine).toBe('*Kes\\_trel waves at Do\\_ran \\*twice\\*.*');
  });

  it('every game line in the executor is written with plainLine', async () => {
    const { readFileSync } = await import('node:fs');
    // Code only: a comment that names fallbackLine is no game line (seventh review).
    const src = readFileSync(new URL('./execute.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    // Each one exactly: the whole value one plainLine template (sixth review: nothing joined on, nothing shorthand).
    const all = src.match(/\bfallbackLine\b(?!\?:)/g) ?? [];
    const tagged = src.match(/\bfallbackLine: plainLine`[^`]*`,\n/g) ?? [];
    expect(all.length).toBeGreaterThanOrEqual(17);
    expect(tagged.length).toBe(all.length);
  });
});
