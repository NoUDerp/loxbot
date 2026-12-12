import { describe, expect, it } from 'vitest';
import { setBiomeResource } from '../../db/repositories/biomeResources.js';
import { defineItem } from '../../db/repositories/itemDefs.js';
import { setPlayerLocation } from '../../db/repositories/players.js';
import { setConsumableEffect } from '../../db/repositories/mood.js';
import { addDiscovery } from '../../db/repositories/playerDiscoveries.js';
import { giveItem } from '../../world/inventory.js';
import { ACTOR, NOW, buildWorld } from '../doEval/world.js';
import { upsertLocation } from '../../db/repositories/locations.js';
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
