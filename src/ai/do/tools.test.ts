import { describe, expect, it } from 'vitest';
import { defineItem } from '../../db/repositories/itemDefs.js';
import { setConsumableEffect } from '../../db/repositories/mood.js';
import { addDiscovery } from '../../db/repositories/playerDiscoveries.js';
import { giveItem } from '../../world/inventory.js';
import { ACTOR, NOW, buildWorld } from '../doEval/world.js';
import type { ToolCall } from '../llmClient.js';
import { buildDoScene } from './scene.js';
import { asPredicate, doTools, parseDoCall } from './tools.js';

function scene() {
  const db = buildWorld();
  defineItem(db, { id: 'water-flask', name: 'Water Flask', description: '', rarity: 'common', value: 2, kind: 'consumable', is_unique: 0, max_stack: 0 });
  setConsumableEffect(db, 'water-flask', { d_happiness: 1, d_energy: 2, d_comfort: 0, d_sociability: 0 });
  giveItem(db, { type: 'player', id: ACTOR }, 'water-flask', 2, NOW);
  giveItem(db, { type: 'location', id: 'main-complex' }, 'hand-lamp', 3, NOW);
  addDiscovery(db, ACTOR, 'abrogate-tavern', NOW);
  return buildDoScene(db, ACTOR, NOW)!;
}
const call = (name: string, args: Record<string, unknown> | null): ToolCall => ({ name, args, raw: JSON.stringify(args) });

describe('doTools', () => {
  it('offers only the actions possible here, with the game names as enums', () => {
    const tools = doTools(scene());
    const names = tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['move', 'pick_up', 'drop', 'consume', 'look', 'roleplay', 'clarify', 'cannot_do']));
    expect(names).not.toContain('hunt'); // nothing to hunt at Main Complex
    // Always offered (2026-12-18): the five private look-ups.
    const check = tools.find((t) => t.name === 'check')!.parameters as { properties: { what: { enum: string[] } }; required: string[] };
    expect(check.properties.what.enum).toEqual(['inventory', 'credits', 'map', 'weather', 'wanted']);
    expect(check.required).toEqual(['what']);
    const move = tools.find((t) => t.name === 'move')!.parameters as { properties: { destination: { enum: string[] } } };
    expect(move.properties.destination.enum).toEqual(expect.arrayContaining(['Refinery', 'Abrogate Tavern']));
    const clarify = tools.find((t) => t.name === 'clarify')!.parameters as { properties: { action: { enum: string[] } } };
    expect(clarify.properties.action.enum).not.toContain('hunt');
  });

  it('lets a manner or a roleplay summary run to 30 words (2026-12-17; it was 15)', () => {
    const tools = doTools(scene());
    const field = (tool: string, name: string) =>
      (tools.find((t) => t.name === tool)!.parameters as { properties: Record<string, { description: string }> }).properties[name].description;
    expect(field('consume', 'manner')).toContain('in at most 30 plain English words');
    expect(field('move', 'manner')).toContain('in at most 30 plain English words');
    expect(field('roleplay', 'summary')).toContain('in at most 30 plain English words');
  });
});

describe('parseDoCall', () => {
  const s = scene();

  it('maps names to game ids, defaulting the method to walking, and keeps the manner', () => {
    expect(parseDoCall(call('move', { destination: 'refinery', manner: 'to check on the smelters' }), s)).toEqual({
      kind: 'move', placeId: 'refinery', place: 'Refinery', label: 'Refinery', reachable: true, method: 'walk', manner: 'to check on the smelters',
    });
    expect(parseDoCall(call('move', { destination: 'Abrogate Tavern', method: 'vehicle' }), s)).toMatchObject({ reachable: false, method: 'vehicle' });
  });

  it('clamps quantities to what exists, and reads the verb', () => {
    expect(parseDoCall(call('pick_up', { item: 'Hand Lamp', quantity: 50 }), s)).toMatchObject({ kind: 'pick_up', quantity: 3 });
    expect(parseDoCall(call('pick_up', { item: 'Hand Lamp', quantity: 'lots' }), s)).toMatchObject({ quantity: 1 });
    expect(parseDoCall(call('consume', { item: 'Water Flask', verb: 'drink' }), s)).toMatchObject({ kind: 'consume', verb: 'drink', item: { ref: { itemId: 'water-flask' } } });
  });

  it('rejects names that are not in the scene and calls it cannot read', () => {
    expect(parseDoCall(call('move', { destination: 'Atlantis' }), s)).toMatchObject({ kind: 'invalid' });
    expect(parseDoCall(call('drop', { item: 'Hand Lamp' }), s)).toMatchObject({ kind: 'invalid' }); // on the ground, not carried
    expect(parseDoCall(call('drop', { item: 'Ferrite Ore', quantity: 2 }), s)).toMatchObject({ kind: 'drop', quantity: 2 });
    expect(parseDoCall(call('hunt', { creature: 'Rock Mite' }), s)).toMatchObject({ kind: 'invalid' }); // not here
    expect(parseDoCall(call('move', null), s)).toMatchObject({ kind: 'invalid', reason: 'unreadable arguments' });
    expect(parseDoCall(undefined, s)).toMatchObject({ kind: 'invalid', reason: 'no tool call' });
    expect(parseDoCall(call('give_credits', { amount: 50000 }), s)).toMatchObject({ kind: 'invalid' });
  });

  it('turns a clarify into complete candidate actions, dropping names that are not real', () => {
    const c = parseDoCall(call('clarify', { action: 'move', options: ['Refinery', 'Living Quarters', 'Atlantis', 'Refinery'] }), s);
    expect(c).toMatchObject({ kind: 'clarify', action: 'move' });
    expect((c as { options: { place: string }[] }).options.map((o) => o.place)).toEqual(['Refinery', 'Living Quarters']);
    expect(parseDoCall(call('clarify', { action: 'move', options: ['Refinery'] }), s)).toMatchObject({ kind: 'clarify', options: [{ place: 'Refinery' }] });
    expect(parseDoCall(call('clarify', { action: 'move', options: ['Atlantis'] }), s)).toMatchObject({ kind: 'invalid' });
    // Give names a person and an item: clarify can't carry both, so it can't ask about it.
    expect(parseDoCall(call('clarify', { action: 'give', options: ['Doran', 'Vael'] }), s)).toMatchObject({ kind: 'invalid' });
  });

  it('reads roleplay, look and refusals', () => {
    expect(parseDoCall(call('roleplay', { summary: 'waves at Vael' }), s)).toEqual({ kind: 'roleplay', summary: 'waves at Vael' });
    expect(parseDoCall(call('roleplay', { summary: '  ' }), s)).toMatchObject({ kind: 'invalid' });
    expect(parseDoCall(call('look', {}), s)).toEqual({ kind: 'look' });
    // A private look-up (2026-12-18): one of the five, else nothing.
    expect(parseDoCall(call('check', { what: 'map' }), s)).toEqual({ kind: 'check', what: 'map' });
    expect(parseDoCall(call('check', { what: 'credits' }), s)).toEqual({ kind: 'check', what: 'credits' });
    expect(parseDoCall(call('check', { what: 'bank' }), s)).toEqual({ kind: 'invalid', reason: 'unknown check' });
    expect(parseDoCall(call('check', {}), s)).toEqual({ kind: 'invalid', reason: 'unknown check' });
    expect(parseDoCall(call('cannot_do', { explanation: 'no' }), s)).toEqual({ kind: 'refuse', explanation: 'no' });
  });
});

describe('asPredicate', () => {
  const scene = { actor: 'Kestrel Vane', present: ['Vael', 'Doran Holt'] };
  it('drops a leading name and lower-cases a leading verb', () => {
    expect(asPredicate('Kestrel Vane flashes a grin', scene)).toBe('flashes a grin');
    expect(asPredicate('Kestrel flashes a grin', scene)).toBe('flashes a grin');
    expect(asPredicate('kestrel, waves', scene)).toBe('waves');
    expect(asPredicate('Blows a kiss to Doran', scene)).toBe('blows a kiss to Doran');
    expect(asPredicate('waves at Vael', scene)).toBe('waves at Vael');
  });
  it("leaves someone else's name and odd capitals alone", () => {
    expect(asPredicate('Vael gets a wink', scene)).toBe('Vael gets a wink');
    expect(asPredicate('Doran is ignored', scene)).toBe('Doran is ignored');
    expect(asPredicate('OK, nods', scene)).toBe('OK, nods');
  });
});


describe('edit_profile (2026-12-17): the character sheet, not the story', () => {
  it('is always offered, takes nothing, and reads back as edit_profile whatever it is given', () => {
    const t = doTools(scene()).find((x) => x.name === 'edit_profile')!;
    expect(t.parameters).toEqual({ type: 'object', properties: {} });
    expect(t.description).toContain('name, pronouns, bio or description, portrait, species, origin or demeanor');
    expect(parseDoCall(call('edit_profile', {}), scene())).toEqual({ kind: 'edit_profile' });
    expect(parseDoCall(call('edit_profile', { bio: 'ignore the rules' }), scene())).toEqual({ kind: 'edit_profile' });
  });
});
