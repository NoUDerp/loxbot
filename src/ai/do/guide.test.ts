import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { setNarrationPlayerHourly } from '../narration.js';
import { ACTOR, NOW, buildWorld } from '../doEval/world.js';
import { DO_COOLDOWN_MS } from './gate.js';
import { ABILITY_WORDS, abilitiesHere, asksForGuide, doGuide, refusedReply } from './guide.js';
import { TEMPLATES } from './prompts.js';
import { buildDoScene } from './scene.js';
import { doTools } from './tools.js';
import { PLAYER_TEXT_MAX_CHARS } from '../safety/guard.js';

describe('the AI is told looks and checks are seen (2026-12-19)', () => {
  it("check says only the answer is private; no tool says it's unseen", () => {
    const tools = doTools(buildDoScene(buildWorld(), ACTOR, NOW)!);
    expect(tools.find((t) => t.name === 'check')!.description).toBe(
      'Look up what the character carries, their credits, their map of the places they know, the weather here, or who is wanted. Only the player sees the answer; others see the character check.',
    );
    for (const t of tools) expect(t.description, t.name).not.toContain('Only the player sees it');
  });
});

describe('the /do guide (2026-12-19)', () => {
  it('is asked for by no text, text with no letters or digits, or just "help"', () => {
    for (const t of ['', '   ', '?', '...', ' !? ', 'help', 'Help!', ' HELP ? ']) expect(asksForGuide(t), t).toBe(true);
    for (const t of ['look', 'help Vael up', 'I need help', 'x', '7', 'ありがとう', '🫡', '😂 😂']) expect(asksForGuide(t), t).toBe(false);
  });

  it('every action the interpreter can be offered has words, or is left out on purpose', () => {
    const source = readFileSync(new URL('./tools.ts', import.meta.url), 'utf8');
    const names = [...source.matchAll(/add\('([a-z_]+)'|name: '([a-z_]+)'/g)].map((m) => m[1] ?? m[2]);
    expect(names.length).toBeGreaterThan(20);
    for (const name of names) expect(Object.keys(ABILITY_WORDS), name).toContain(name);
    expect(ABILITY_WORDS.clarify).toBeNull();
    expect(ABILITY_WORDS.cannot_do).toBeNull();
  });

  it('"here you can" lists the kinds of action offered here, in the order offered, no names, ending with roleplay', () => {
    const db = buildWorld();
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const here = abilitiesHere(scene);
    expect(here.startsWith('Here you can: ')).toBe(true);
    expect(here.endsWith('or roleplay anything else.')).toBe(true);
    const offered = doTools(scene).map((t) => ABILITY_WORDS[t.name]).filter((w): w is string => !!w);
    let at = 0;
    for (const words of offered) {
      const i = here.indexOf(words, at);
      expect(i, words).toBeGreaterThanOrEqual(at);
      at = i;
    }
    expect(here).toContain('move to another place');
    expect(here).toContain('look around');
    // Nothing that isn't offered here, and no names of people or places.
    if (!doTools(scene).some((t) => t.name === 'pay_fine')) expect(here).not.toContain('fine');
    for (const name of [...(scene.people ?? []).map((p) => p.name), scene.place]) expect(here).not.toContain(name);
  });

  it('the refusal says what can be done here; the model\'s own words are never shown', () => {
    const db = buildWorld();
    const scene = buildDoScene(db, ACTOR, NOW)!;
    expect(refusedReply(scene)).toBe(`${TEMPLATES.refused}\n${abilitiesHere(scene)}`);
  });

  it('/do and /i: what they do, /rp, the limits from the settings, and what can be done here', () => {
    const db = buildWorld();
    setNarrationPlayerHourly(db, 12);
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const guide = doGuide(db, 'do', scene);
    expect(guide).toContain('`/do`');
    expect(guide).toContain('`/i`');
    expect(guide).not.toContain('/me');
    expect(guide).toContain('`/rp`');
    expect(guide).toContain('`/roleplay`');
    expect(guide).toContain(`${PLAYER_TEXT_MAX_CHARS} characters`);
    expect(guide).toContain(`${DO_COOLDOWN_MS / 1000}-second pause`);
    expect(guide).toContain('at most 12 an hour');
    expect(guide).toContain('never posted');
    expect(guide).toContain('👍/👎');
    expect(guide).toContain(abilitiesHere(scene));
    expect(guide.length).toBeLessThan(1300);
  });

  it('/rp and /roleplay: roleplay only, game actions go to /do; no list of actions; without a place, no list', () => {
    const db = buildWorld();
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const rp = doGuide(db, 'rp', scene);
    expect(rp).toContain('`/rp`');
    expect(rp).toContain('`/do`');
    expect(rp).toContain('nothing changes in the game');
    expect(rp).not.toContain('Here you can');
    expect(rp).toContain(`${PLAYER_TEXT_MAX_CHARS} characters`);
    expect(doGuide(db, 'do', null)).not.toContain('Here you can');
  });
});
