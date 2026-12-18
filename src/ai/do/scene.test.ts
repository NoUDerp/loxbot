import { describe, expect, it } from 'vitest';
import { setBiomeResource } from '../../db/repositories/biomeResources.js';
import { defineItem } from '../../db/repositories/itemDefs.js';
import { setPlayerLocation } from '../../db/repositories/players.js';
import { setConsumableEffect } from '../../db/repositories/mood.js';
import { addDiscovery } from '../../db/repositories/playerDiscoveries.js';
import { giveItem } from '../../world/inventory.js';
import { ACTOR, NOW, buildWorld } from '../doEval/world.js';
import { upsertLocation } from '../../db/repositories/locations.js';
import { createCorpse } from '../../db/repositories/corpses.js';
import { setRecipe } from '../../db/repositories/recipes.js';
import { setRecipeItem } from '../../db/repositories/recipeItems.js';
import { setBiomeEncounter } from '../../db/repositories/biomeEncounters.js';
import { upsertSpawn } from '../../db/repositories/encounterSpawns.js';
import { buildDoScene, sceneText } from './scene.js';
import { parseDoCall } from './tools.js';

describe('buildDoScene', () => {
  it('lists the places the player knows of, marking which are reachable from here', () => {
    const db = buildWorld();
    expect(buildDoScene(db, ACTOR, NOW)!.places.some((p) => p.id === 'abrogate-tavern')).toBe(false); // undiscovered
    addDiscovery(db, ACTOR, 'abrogate-tavern', NOW);
    const scene = buildDoScene(db, ACTOR, NOW)!;
    expect(scene.place).toBe('Main Complex');
    expect(scene.planet).toBe('Retaw');
    const byName = Object.fromEntries(scene.places.map((p) => [p.name, p]));
    expect(byName.Refinery).toMatchObject({ id: 'refinery', reachable: true });
    expect(byName['Abrogate Tavern']).toMatchObject({ id: 'abrogate-tavern', reachable: false, planet: 'Relaah' });
    expect(scene.places.some((p) => p.id === 'main-complex')).toBe(false);
    expect(scene.present).toEqual(expect.arrayContaining(['Vael', 'Doran']));
  });

  it('maps carried, ground and consumable items to the game ids, naming uniques apart', () => {
    const db = buildWorld();
    defineItem(db, { id: 'water-flask', name: 'Water Flask', description: '', rarity: 'common', value: 2, kind: 'consumable', is_unique: 0, max_stack: 0 });
    setConsumableEffect(db, 'water-flask', { d_happiness: 1, d_energy: 2, d_comfort: 0, d_sociability: 0 });
    giveItem(db, { type: 'player', id: ACTOR }, 'water-flask', 2, NOW);
    giveItem(db, { type: 'location', id: 'main-complex' }, 'ferrite-ore', 3, NOW);
    const scene = buildDoScene(db, ACTOR, NOW)!;
    expect(scene.consumables).toEqual([{ name: 'Water Flask', display: 'Water Flask', ref: { kind: 'stack', itemId: 'water-flask' }, quantity: 2 }]);
    expect(scene.carrying.map((i) => i.name)).toContain('Water Flask');
    expect(scene.ground).toEqual([{ name: 'Ferrite Ore', display: 'Ferrite Ore', ref: { kind: 'stack', itemId: 'ferrite-ore' }, quantity: 3 }]);
  });

  it('lists what can be hunted and harvested here', () => {
    const db = buildWorld();
    setPlayerLocation(db, ACTOR, 'abrogate-mine');
    setBiomeResource(db, { biome: 'tunnels', item_id: 'ferrite-ore', method: 'mine', max_amount: 50, regen_rate: 1, extraction_rate: 5, session_seconds: 300 });
    const scene = buildDoScene(db, ACTOR, NOW)!;
    expect(scene.creatures).toEqual([{ name: 'Rock Mite', id: 'rock-mite' }]);
    expect(scene.resources).toEqual([{ name: 'Ferrite Ore', itemId: 'ferrite-ore', method: 'mine' }]);
  });

  it('gives duplicate names unique labels for the model, keeping the game name for display', () => {
    const db = buildWorld();
    upsertLocation(db, { id: 'refinery-2', planet: 'relaah', place: 'refinery-2', name: 'Refinery', now: 0 });
    addDiscovery(db, ACTOR, 'refinery-2', NOW);
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const twins = scene.places.filter((p) => p.display === 'Refinery');
    expect(twins.map((p) => p.name).sort()).toEqual(['Refinery (Relaah)', 'Refinery (Retaw)']);
    expect(parseDoCall({ name: 'move', args: { destination: 'Refinery (Relaah)' }, raw: '' }, scene)).toMatchObject({ placeId: 'refinery-2', place: 'Refinery', label: 'Refinery (Relaah)', reachable: false });
  });

  it("lists remains with something in them (the player's own, numbered when two share a name), recipes and ruins (2026-12-18)", () => {
    const db = buildWorld();
    const empty = buildDoScene(db, ACTOR, NOW)!;
    expect([empty.remains, empty.recipes, empty.ruins]).toEqual([[], [], []]);
    // Nothing new in the scene text where there are none.
    expect(sceneText(empty)).not.toMatch(/Remains here|Can be crafted|Ruins to pillage/);
    const d1 = createCorpse(db, { location_id: 'main-complex', owner_id: 'doran', died_at: 0 });
    const d2 = createCorpse(db, { location_id: 'main-complex', owner_id: 'doran', died_at: 1 });
    const mine = createCorpse(db, { location_id: 'main-complex', owner_id: ACTOR, died_at: 2 });
    createCorpse(db, { location_id: 'main-complex', owner_id: 'vael', died_at: 3 }); // holds nothing: left out
    createCorpse(db, { location_id: 'refinery', owner_id: 'vael', died_at: 3 }); // elsewhere
    for (const id of [d1, d2, mine]) giveItem(db, { type: 'corpse', id: String(id) }, 'data-shard', 1, 0);
    setRecipe(db, { id: 'lamp-kit', name: 'Lamp Kit', required_biome: null });
    setRecipeItem(db, 'lamp-kit', 'input', 'ferrite-ore', 2);
    setRecipeItem(db, 'lamp-kit', 'output', 'hand-lamp', 1);
    setRecipe(db, { id: 'deep-kit', name: 'Deep Kit', required_biome: 'tunnels' }); // not here
    const s = buildDoScene(db, ACTOR, NOW)!;
    expect(s.remains.map((r) => [r.label, r.corpseId, r.owner, r.own])).toEqual([
      ['remains of Doran', d1, 'Doran', false], ['remains of Doran #2', d2, 'Doran', false], ['your own remains', mine, 'Kestrel', true],
    ]);
    expect(s.recipes).toEqual([{ name: 'Lamp Kit', display: 'Lamp Kit', recipeId: 'lamp-kit', inputs: '2× Ferrite Ore', outputs: '1× Hand Lamp' }]);
    const text = sceneText(s);
    expect(text).toContain('- Remains here: remains of Doran (holding Data Shard); remains of Doran #2 (holding Data Shard); your own remains (holding Data Shard)');
    expect(text).toContain('- Can be crafted here: Lamp Kit (2× Ferrite Ore → 1× Hand Lamp)');
    // A ruin, where there is one.
    setPlayerLocation(db, ACTOR, 'abrogate-mine');
    setBiomeEncounter(db, { id: 'old-vault', biome: 'tunnels', name: 'Old Vault', kind: 'ruin', success_chance: 0.5, death_chance: 0.2, max_spawns: 2, regen_rate: 0 });
    upsertSpawn(db, 'abrogate-mine', 'old-vault', 1, 0);
    const mine2 = buildDoScene(db, ACTOR, NOW)!;
    expect(mine2.ruins).toEqual([{ name: 'Old Vault', id: 'old-vault' }]);
    expect(mine2.recipes.map((r) => r.name).sort()).toEqual(['Deep Kit', 'Lamp Kit']);
    expect(sceneText(mine2)).toContain('- Ruins to pillage here: Old Vault');
  });

  it('is null for someone who is not an active, placed character', () => {
    expect(buildDoScene(buildWorld(), 'nobody', NOW)).toBeNull();
  });

  it('renders the scene for the interpreter', () => {
    const db = buildWorld();
    addDiscovery(db, ACTOR, 'abrogate-tavern', NOW);
    const text = sceneText(buildDoScene(db, ACTOR, NOW)!);
    expect(text).toContain("Player's character: Kestrel");
    expect(text).toContain('Paths from here: ');
    expect(text).toContain('Refinery');
    expect(text).toContain('Abrogate Tavern (on Relaah)');
  });
});
