import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import { recordSceneLine } from '../db/repositories/sceneLines.js';
import { addServerTerm } from './safety/blocklist.js';
import { setAiBlocked, setSceneLineCount } from './narration.js';
import { SCENE_LINE_MAX_CHARS, placeNames, recentLinesFor, repeatedPhrase } from './recentLines.js';

const fresh = () => {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
};
const NOW = 10 * 60 * 60 * 1000;
const add = (db: ReturnType<typeof fresh>, texts: string[]) =>
  texts.forEach((text, i) => recordSceneLine(db, { channelId: 'port', messageId: `m${i}`, text, at: NOW - 60_000 + i }));

/** The scene so far (2026-12-19): what the narrator is given, and when its line repeats one of them. */
describe('recentLinesFor', () => {
  it("gives the place's last lines, as many as the setting says; none at 0", () => {
    const db = fresh();
    add(db, ['one', 'two', 'three', 'four', 'five', 'six']);
    expect(recentLinesFor(db, 'port', NOW)).toEqual(['two', 'three', 'four', 'five', 'six']);
    setSceneLineCount(db, 2);
    expect(recentLinesFor(db, 'port', NOW)).toEqual(['five', 'six']);
    setSceneLineCount(db, 0);
    expect(recentLinesFor(db, 'port', NOW)).toEqual([]);
  });

  it("drops a line that now hits a blocked word, or names the character of a player who is now AI-blocked", () => {
    const db = fresh();
    createPlayer(db, { userId: 'u1', characterName: 'Kael Voss', species: 'human', locationId: 'port', now: 0 });
    add(db, ['Kael Voss waves.', 'Mira hums a grimtune.', 'Mira laughs.', 'Kael Vossberg nods.']);
    addServerTerm(db, 'grimtune');
    setAiBlocked(db, 'u1', true);
    expect(recentLinesFor(db, 'port', NOW)).toEqual(['Mira laughs.', 'Kael Vossberg nods.']);
  });

  it(`clips a long line to ${400} characters at a word`, () => {
    const db = fresh();
    add(db, [`${'word '.repeat(120)}end`]);
    const [line] = recentLinesFor(db, 'port', NOW);
    expect(SCENE_LINE_MAX_CHARS).toBe(400);
    expect(line!.length).toBeLessThanOrEqual(400);
    expect(line).toMatch(/word…$/);
  });
});

describe('repeatedPhrase', () => {
  // From the live log (2026-12-19), with the characters renamed.
  const earlier = [
    'The damp salt air of the docking bay carries the hum of machinery and the distant crash of waves. Mara squints across the grated floor.',
    'At the port, the air carries the tang of recycled oxygen and distant engine fumes.',
  ];

  it('finds a run of five or more words shared with an earlier line', () => {
    expect(repeatedPhrase('The damp salt air of the docking bay hangs heavy between them as Tovin looks away.', earlier, ['Tovin']))
      .toBe('The damp salt air of the docking bay');
    expect(repeatedPhrase('A hush falls; the air carries the tang of recycled oxygen as Tovin waits.', earlier, ['Tovin']))
      .toBe('the air carries the tang of recycled oxygen');
  });

  it('finds the same first four words', () => {
    expect(repeatedPhrase('The humid harbour wind rises as Tovin waits.', ['The humid harbour wind drops, and Mara sighs.'], ['Tovin', 'Mara']))
      .toBe('The humid harbour wind');
    // Not when a name is among the first four words: "Tovin steps closer to" is ordinary.
    expect(repeatedPhrase('Tovin steps closer to the rail.', ['Mara steps closer to the hatch.'], ['Tovin', 'Mara'])).toBeNull();
  });

  it('lets the same image in other words pass, and runs of common words', () => {
    expect(repeatedPhrase('Humid, briny air hangs over the docks as Tovin stretches.', earlier, ['Tovin'])).toBeNull();
    expect(repeatedPhrase('Tovin looks up at the sky and then at the sea.', ['Mara looks up at the sky and then at the door.'], ['Tovin', 'Mara']))
      .toBeNull();
  });

  it('ignores names and required strings, so a shared name never makes a run', () => {
    const keep = ['Tovin Arkwright of Deep Hollow', 'a crate of filtered water'];
    expect(repeatedPhrase(
      'Tovin Arkwright of Deep Hollow sets down a crate of filtered water.',
      ['Tovin Arkwright of Deep Hollow lifts a crate of filtered water high.'],
      keep,
    )).toBeNull();
  });

  it('skips languages written without spaces, and has nothing to compare without earlier lines', () => {
    expect(repeatedPhrase('湿った潮風が港を吹き抜け、トヴィンは目を細める。', ['湿った潮風が港を吹き抜け、マラは笑う。'], [])).toBeNull();
    expect(repeatedPhrase('The damp salt air of the docking bay hangs heavy.', [], [])).toBeNull();
  });

  it("ignores the place's own names, as slug or words (live: \"hum of Landing Port 36\")", () => {
    expect(placeNames({ place: 'landing-port-36', planet: 'retaw' })).toEqual(['landing-port-36', 'landing port 36', 'retaw']);
    expect(placeNames({})).toEqual([]);
    const earlier = ['Cargo shifts to the hum of Landing Port 36 at dusk.'];
    const line = 'Tovin waits to the hum of Landing Port 36, coat dripping.';
    expect(repeatedPhrase(line, earlier, ['Tovin'])).toBe('to the hum of Landing Port 36');
    expect(repeatedPhrase(line, earlier, ['Tovin', ...placeNames({ place: 'landing-port-36', planet: 'retaw' })])).toBeNull();
  });
});
