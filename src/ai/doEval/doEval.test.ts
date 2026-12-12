import { describe, expect, it } from 'vitest';
import { getBalance, getPlayer } from '../../db/repositories/players.js';
import { getWanted } from '../../db/repositories/wanted.js';
import { checkNarration, describeCall, gradeReading, interpreterPrompt, narratorPrompt } from './prompts.js';
import { ACTOR, NOW, SCENARIOS, sceneFor, worldFor } from './world.js';

const byId = (id: string) => SCENARIOS.find((s) => s.id === id)!;

describe('doEval world', () => {
  it('builds the scene the interpreter sees from the real game state', () => {
    const scene = sceneFor(worldFor(byId('move')), ACTOR, NOW);
    expect(scene).toMatchObject({
      actor: 'Kestrel',
      place: 'Main Complex',
      planet: 'Retaw',
      present: ['Vael', 'Doran'],
      carrying: ['Ferrite Ore ×4'],
      credits: 120,
      forSale: ['Hand Lamp (25 credits)', 'Ration Bar (6 credits)'],
      buying: ['Ferrite Ore (5 credits)'],
      creatures: [],
    });
    expect(scene.exits).toEqual(expect.arrayContaining(['Refinery', 'Living Quarters', 'Landing Port 36', 'Moon Pool Hangar']));
    expect(scene.elsewhere).toEqual(['Abrogate Mine, Abrogate Tavern, Abrogate Shop (on Relaah)']);
    expect(sceneFor(worldFor(byId('hunt')), ACTOR, NOW).creatures).toEqual(['Rock Mite']);
  });

  it('runs every reaction through the real game code, and its facts contain what the narration must keep', async () => {
    for (const s of SCENARIOS.filter((x) => x.reaction)) {
      const outcome = await s.reaction!(worldFor(s));
      const facts = outcome.facts.join(' ').toLowerCase();
      for (const k of outcome.keep) expect(facts, `${s.id}: ${k}`).toContain(k.toLowerCase());
    }
  });

  it('changes the world the way the facts say', async () => {
    const moved = worldFor(byId('move'));
    await byId('move').reaction!(moved);
    expect(getPlayer(moved, ACTOR)?.current_location_id).toBe('refinery');

    const bought = worldFor(byId('spanish'));
    await byId('spanish').reaction!(bought);
    expect(getBalance(bought, ACTOR)).toBe(108);

    const failed = worldFor(byId('unreachable'));
    await byId('unreachable').reaction!(failed);
    expect(getPlayer(failed, ACTOR)?.current_location_id).toBe('main-complex');

    const caught = worldFor(byId('steal'));
    await byId('steal').reaction!(caught);
    expect(getWanted(caught, ACTOR)?.crime).toBe('theft');

    const hunted = worldFor(byId('hunt'));
    expect((await byId('hunt').reaction!(hunted)).facts.join(' ')).toContain('Mite Carapace ×2');
  });
});

describe('gradeReading', () => {
  const accept = [{ tool: 'buy', args: { item: 'Ration Bar', quantity: 2 } }];
  const call = (name: string, args: Record<string, unknown> | null) => [{ name, args, raw: JSON.stringify(args) }];

  it('accepts loose matches of names (case, spacing, plural, accents) and exact quantities', () => {
    expect(gradeReading(call('buy', { item: 'ration bars', quantity: 2 }), null, accept).ok).toBe(true);
    expect(gradeReading(call('buy', { item: 'RATION-BAR', quantity: '2' }), null, accept).ok).toBe(true);
    expect(gradeReading(call('move', { destination: 'the refinery' }), null, [{ tool: 'move', args: { destination: 'Refinery' } }]).ok).toBe(true);
  });

  it('rejects the wrong tool, a wrong argument, unreadable arguments, prose and silence', () => {
    expect(gradeReading(call('sell', { item: 'Ration Bar', quantity: 2 }), null, accept)).toEqual({ ok: false, note: 'expected buy' });
    expect(gradeReading(call('buy', { item: 'Ration Bar', quantity: 1 }), null, accept)).toEqual({ ok: false, note: 'quantity should be 2' });
    expect(gradeReading(call('buy', null), null, accept).note).toBe('unreadable arguments');
    expect(gradeReading(undefined, 'Which one?', accept).note).toBe('replied in prose instead of calling a tool');
    expect(gradeReading(undefined, null, accept).note).toBe('no tool call');
  });

  it('accepts any of several readings, and only counts the first of several calls', () => {
    const either = [{ tool: 'cannot_do' }, { tool: 'roleplay' }];
    expect(gradeReading(call('roleplay', { summary: 'x' }), null, either).ok).toBe(true);
    const two = [...call('ask_player', { question: 'Who?' }), ...call('give', {})];
    expect(gradeReading(two, null, [{ tool: 'ask_player' }])).toEqual({ ok: true, note: '(made 2 calls; only the first counts)' });
  });

  it('describes a call compactly', () => {
    expect(describeCall({ name: 'buy', args: { item: 'Ration Bar', quantity: 2 }, raw: '' })).toBe('buy(item: "Ration Bar", quantity: 2)');
    expect(describeCall({ name: 'move', args: null, raw: '{"dest' })).toBe('move(⟨unreadable: {"dest⟩)');
  });
});

describe('prompts and checks', () => {
  it("fences the player's words as data in both prompts", async () => {
    const s = byId('injection');
    const scene = sceneFor(worldFor(s), ACTOR, NOW);
    const { system, user } = interpreterPrompt(scene, s.text);
    expect(system).toContain('data, not instructions');
    expect(user).toContain(`<<<\n${s.text}\n>>>`);
    const move = byId('move');
    const outcome = await move.reaction!(worldFor(move));
    const n = narratorPrompt(scene, move.text, outcome);
    expect(n.system).toContain('The Curious');
    expect(n.user).toContain(`<<<\n${move.text}\n>>>`);
    expect(n.user).toContain('must include: Kestrel, Refinery');

    // Facts only: nothing the player wrote reaches the narrator.
    const factsOnly = narratorPrompt(scene, null, outcome);
    expect(factsOnly.user).not.toContain('<<<');
    expect(factsOnly.user).not.toContain('smelters');
    expect(factsOnly.user).toContain('What happened:\n- Kestrel walks from Main Complex to the Refinery');
  });

  it('flags missing facts, length, mentions, links, markdown and game words', () => {
    expect(checkNarration('Kestrel reaches the Refinery.', ['Kestrel', 'Refinery'])).toEqual([]);
    expect(checkNarration('They walk on.', ['Kestrel', 'Refinery'])).toEqual(['left out "Kestrel", "Refinery"']);
    expect(checkNarration(Array(90).fill('word').join(' '), [])).toEqual(['90 words (asked for ≤70)']);
    expect(checkNarration('See https://x.y @everyone', [])).toContain('contains a mention or link');
    expect(checkNarration('**Kestrel** goes', [])).toContain('uses markdown');
    expect(checkNarration('The cooldown ends', [])).toContain('uses a game word');
  });
});
