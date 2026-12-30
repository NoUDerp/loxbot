import { describe, expect, it } from 'vitest';
import { createPlayer, setCharacterProfile, setPlayerLocation } from '../../db/repositories/players.js';
import { addFamiliarity, getFamiliarity } from '../../world/familiarity.js';
import type { MovementDeps } from '../../types.js';
import { ACTOR, NOW, buildWorld, evalHooks } from '../doEval/world.js';
import { executeDoAction, type RunnableAction } from './execute.js';
import { clarifyQuestion, interpreterPrompt, optionLabel } from './prompts.js';
import { buildDoScene } from './scene.js';
import { doTools, parseDoCall, type DoAction } from './tools.js';

/** Kestrel, Vael and Doran in the Main Complex. */
function setup() {
  const db = buildWorld();
  setCharacterProfile(db, 'vael', { pronouns: 'she/her', bio: 'A glossy black corvid.' });
  const movement: MovementDeps = { db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} };
  const exec = (action: DoAction, now = NOW) =>
    executeDoAction(buildDoScene(db, ACTOR, now)!, action as RunnableAction, { movement, now, rng: () => 0.5, ask: { choice: async () => 0, yesNo: async () => true }, hooks: evalHooks() });
  const run = (args: Record<string, unknown>, now = NOW) => {
    const action = parseDoCall({ name: 'look_at', args, raw: '' }, buildDoScene(db, ACTOR, now)!);
    expect(action.kind).toBe('look_at');
    return exec(action, now);
  };
  return { db, run, exec };
}


describe('/do looks someone over, as /look (2026-12-17)', () => {
  it('offers look_at when someone else is here, with the people here as its choices, and no "how or why"', () => {
    const { db } = setup();
    const tool = doTools(buildDoScene(db, ACTOR, NOW)!).find((t) => t.name === 'look_at')!;
    const props = (tool.parameters as { properties: Record<string, { enum?: string[] }>; required: string[] }).properties;
    expect([...props.person.enum!].sort()).toEqual(['Doran', 'Vael']);
    expect(Object.keys(props)).toEqual(['person']);
    expect(tool.description).toMatch(/profile/);
    // Others see the look (2026-12-19): the AI isn't told it's private.
    expect(tool.description).toContain('Only the player learns what they see; others see the look.');
    expect(tool.description).not.toContain('Only the player sees it');
    setPlayerLocation(db, ACTOR, 'refinery'); // alone there
    expect(doTools(buildDoScene(db, ACTOR, NOW)!).map((t) => t.name)).not.toContain('look_at');
  });

  it('reads the person, by label or loosely, and nobody else', () => {
    const { db } = setup();
    const scene = buildDoScene(db, ACTOR, NOW)!;
    expect(parseDoCall({ name: 'look_at', args: { person: 'Vael' }, raw: '' }, scene)).toMatchObject({ kind: 'look_at', person: { userId: 'vael', name: 'Vael' } });
    expect(parseDoCall({ name: 'look_at', args: { person: 'vael' }, raw: '' }, scene)).toMatchObject({ kind: 'look_at', person: { userId: 'vael' } });
    expect(parseDoCall({ name: 'look_at', args: { person: 'Nobody' }, raw: '' }, scene)).toEqual({ kind: 'invalid', reason: 'unknown person' });
    expect(parseDoCall({ name: 'look_at', args: {}, raw: '' }, scene)).toEqual({ kind: 'invalid', reason: 'unknown person' });
  });

  it('two characters with the same name: the player is asked which', () => {
    const { db } = setup();
    createPlayer(db, { userId: 'vael2', characterName: 'Vael', species: 'corvid', locationId: 'main-complex', now: 0 });
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const tools = doTools(scene);
    const clarify = tools.find((t) => t.name === 'clarify')!;
    expect((clarify.parameters as { properties: { action: { enum: string[] } } }).properties.action.enum).toContain('look_at');
    const action = parseDoCall({ name: 'clarify', args: { action: 'look_at', options: ['Vael (1)', 'Vael (2)'] }, raw: '' }, scene);
    expect(action).toMatchObject({ kind: 'clarify', action: 'look_at' });
    if (action.kind !== 'clarify') throw new Error('not clarify');
    // No confirmation follows a look, so the question says whose character each is, as a risky action's does (review).
    expect(clarifyQuestion('look_at', action.options)).toBe('Look at whom? Vael (1) is <@vael>; Vael (2) is <@vael2>.');
    expect(action.options.map(optionLabel)).toEqual(['Vael (1)', 'Vael (2)']);
  });

  it("runs the game's own look: the card, the gain in knowing them, no narrator; unnoticed, no words beside the card", async () => {
    const { db, run } = setup();
    const before = getFamiliarity(db, ACTOR, 'vael');
    const out = await run({ person: 'Vael' });
    expect(out.ok).toBe(true);
    expect(out.narration).toBeUndefined();
    // Seen (2026-12-19): a glance, a card of its icon line (2026-12-29), at most once per 10 minutes for the same person here.
    expect(out).toMatchObject({ publicLine: '👁️ Kestrel looks Vael over', quiet: true });
    expect(out.privateReply).toBe('');
    expect(out.card).toMatchObject({ ok: true, profile: { name: 'Vael', pronouns: 'she/her', bio: 'A glossy black corvid.' }, lookerName: 'Kestrel', noticed: false });
    expect(out.card!.gained).toBeGreaterThan(0);
    expect(getFamiliarity(db, ACTOR, 'vael')).toBe(before + out.card!.gained);
    expect(out.card!.familiarity).toBe(before + out.card!.gained);
  });

  it('noticed: the player is told; the seen line stands for the notice, and the notice keeps its hour (as /look)', async () => {
    const { db, run } = setup();
    addFamiliarity(db, 'vael', ACTOR, 60);
    const out = await run({ person: 'Vael' });
    expect(out.privateReply).toBe('**Vael** noticed you looking.');
    expect(out.publicLine).toBe('👁️ Kestrel looks Vael over');
    expect(out.card?.noticed).toBe(true);
    // Within 10 minutes: no seen line, and the notice was used by the first: nothing posted.
    const again = await run({ person: 'Vael' }, NOW + 60_000);
    expect(again.privateReply).toBe('**Vael** noticed you looking.');
    expect(again.publicLine).toBeUndefined();
    // After 10 minutes the seen line again; the notice's hour isn't up, and it isn't needed.
    expect((await run({ person: 'Vael' }, NOW + 11 * 60_000)).publicLine).toBe('👁️ Kestrel looks Vael over');
  });

  it('within the seen line\'s 10 minutes, a noticed look still gets the old notice when its own limits allow', async () => {
    const { db, run } = setup();
    expect((await run({ person: 'Vael' })).publicLine).toBe('👁️ Kestrel looks Vael over'); // unnoticed: the notice isn't used
    addFamiliarity(db, 'vael', ACTOR, 60);
    const again = await run({ person: 'Vael' }, NOW + 60_000);
    expect(again).toMatchObject({ publicLine: '👁️ Vael notices Kestrel watching', quiet: true }); // a glance card now, not a narration (2026-12-29)
  });

  it('someone who left before the look ran is not there to look at', async () => {
    const { db, exec } = setup();
    const action = parseDoCall({ name: 'look_at', args: { person: 'Vael' }, raw: '' }, buildDoScene(db, ACTOR, NOW)!);
    setPlayerLocation(db, 'vael', 'refinery');
    expect(await exec(action)).toEqual({ ok: false, privateReply: "There's no one by that name here." });
    expect(getFamiliarity(db, ACTOR, 'vael')).toBe(0);
  });

  it('the interpreter is told a look at someone is look_at, and a look meant to be seen is roleplay', () => {
    const { system } = interpreterPrompt('scene', 'look vael over');
    expect(system).toContain('- look_at, when it is offered, when they want to look over another character here: study, inspect or size them up, or learn who they are;');
    expect(system).toContain('A look meant to be seen (a glare, a nod) is roleplay.');
    expect(system).toContain('Someone who isn\'t here can\'t be looked over: call cannot_do.');
    expect(system).not.toContain('a wink, a nod'); // a wink is the young rule's (review)
    // Roleplay prose often looks at someone: that stays narrated, not a silent private look.
    expect(system).toContain('So is a look that comes with speech or another gesture ("look at Vael and shrug").');
  });
});
