import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, setCharacterProfile } from '../db/repositories/players.js';
import { recordSceneLine } from '../db/repositories/sceneLines.js';
import { addServerTerm } from './safety/blocklist.js';
import { setAiBlocked, setSceneLineCount } from './narration.js';
import { SCENE_LINE_MAX_CHARS, characterNames, handoverClaim, placeNames, repeatedLook, repeatedOpening, repeatedPhrase, repetition } from './recentLines.js';
import { memoryFor } from './storyMemory.js';

/** Story memory (2026-12-27): `memoryFor` took over from recentLinesFor; its recent lines, as these tests know them. */
const recentLinesFor = async (db: Database.Database, channelId: string, now: number) => (await memoryFor(db, { channelId, room: false }, [], now)).lines;

const fresh = () => {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
};
const NOW = 10 * 60 * 60 * 1000;
const add = (db: ReturnType<typeof fresh>, texts: string[]) =>
  texts.forEach((text, i) => recordSceneLine(db, { channelId: 'port', messageId: `m${i}`, text, at: NOW - 60_000 + i }));

/** The scene so far (2026-12-19): what the narrator is given, and when its line repeats one of them. */
describe('recentLinesFor', async () => {
  it("gives the place's last lines, as many as the setting says; none at 0", async () => {
    const db = fresh();
    add(db, ['one', 'two', 'three', 'four', 'five', 'six']);
    setSceneLineCount(db, 5);
    expect((await recentLinesFor(db, 'port', NOW))).toEqual(['two', 'three', 'four', 'five', 'six']);
    setSceneLineCount(db, 2);
    expect((await recentLinesFor(db, 'port', NOW))).toEqual(['five', 'six']);
    setSceneLineCount(db, 0);
    expect((await recentLinesFor(db, 'port', NOW))).toEqual([]);
  });

  it('hides numbers, so the number check never stops a line for one carried from an earlier line (paid check, 2026-12-19)', async () => {
    const db = fresh();
    add(db, ['Vael points at pad 3 and laughs.', 'A pouch of 1,500 credits changes hands.', "Landing Port 36's lamps hum.", '３番の発着場に雨が降る。', 'The ½ moon rises.']);
    expect((await recentLinesFor(db, 'port', NOW))).toEqual(['Vael points at pad and laughs.', 'A pouch of credits changes hands.', "Landing Port's lamps hum.", '番の発着場に雨が降る。', 'The moon rises.']);
  });

  it('runs the filters on the line as the narrator would see it, numbers hidden, too (review)', async () => {
    const db = fresh();
    createPlayer(db, { userId: 'u1', characterName: 'Kael Voss', species: 'human', locationId: 'port', now: 0 });
    setAiBlocked(db, 'u1', true);
    addServerTerm(db, 'grimtune');
    add(db, ['A grim7tune plays.', 'Ka3el waves.', 'The rain falls.']);
    expect((await recentLinesFor(db, 'port', NOW))).toEqual(['The rain falls.']);
  });

  it("drops a line that now hits a blocked word, or names the character of a player who is now AI-blocked", async () => {
    const db = fresh();
    createPlayer(db, { userId: 'u1', characterName: 'Kael Voss', species: 'human', locationId: 'port', now: 0 });
    add(db, ['Kael Voss waves.', 'Mira hums a grimtune.', 'Mira laughs.', 'Kael nods.', 'Kaelin nods.', 'The voss tide rolls in.']);
    addServerTerm(db, 'grimtune');
    setAiBlocked(db, 'u1', true);
    // Any word of the name counts (review): "Kael" alone. A word inside another ("Kaelin") doesn't; "voss" alone does.
    expect((await recentLinesFor(db, 'port', NOW))).toEqual(['Mira laughs.', 'Kaelin nods.']);
  });

  it("doesn't drop every line for a common word in a blocked name (\"Mara the Red\")", async () => {
    const db = fresh();
    createPlayer(db, { userId: 'u2', characterName: 'Mara the Red', species: 'human', locationId: 'port', now: 0 });
    setAiBlocked(db, 'u2', true);
    add(db, ['The rain falls.', 'Red laughs at the crew.', 'Mara waves.', 'The crew waits for the shuttle.']);
    expect((await recentLinesFor(db, 'port', NOW))).toEqual(['The rain falls.', 'The crew waits for the shuttle.']);
  });

  it('filters before counting, so older clean lines fill the places of dropped ones (review)', async () => {
    const db = fresh();
    addServerTerm(db, 'grimtune');
    add(db, ['old one', 'old two', ...Array.from({ length: 5 }, (_, i) => `grimtune ${i}`)]);
    expect((await recentLinesFor(db, 'port', NOW))).toEqual(['old one', 'old two']);
  });

  it("drops a line with romance in it that names a character whose profile now says they're under 18 (review)", async () => {
    const db = fresh();
    createPlayer(db, { userId: 'pip', characterName: 'Pip', species: 'human', locationId: 'port', now: 0 });
    add(db, ['Vael kisses Pip by the railing.', 'Pip waves at Vael.', 'Vael kisses Mira.']);
    expect((await recentLinesFor(db, 'port', NOW))).toHaveLength(3);
    setCharacterProfile(db, 'pip', { bio: 'Pip is 15 and new to the port.' });
    expect((await recentLinesFor(db, 'port', NOW))).toEqual(['Pip waves at Vael.', 'Vael kisses Mira.']);
  });

  it(`clips a long line to ${400} characters at a word`, async () => {
    const db = fresh();
    add(db, [`${'word '.repeat(120)}end`]);
    const [line] = await recentLinesFor(db, 'port', NOW);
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

  // The review (2026-12-19).
  it("doesn't count the event's own words: the same facts told again aren't a repeat", () => {
    const earlier = ['Vael bets 50 credits on dice and wins, grinning.'];
    const line = 'Kestrel bets 50 credits on dice and wins at last.';
    expect(repeatedPhrase(line, earlier, ['Vael', 'Kestrel'])).toBe('bets 50 credits on dice and wins');
    expect(repeatedPhrase(line, earlier, ['Vael', 'Kestrel'], 'Kestrel bets 50 credits on dice and wins 50.')).toBeNull();
    // A flourish of the narrator's own still counts.
    expect(repeatedPhrase('Kestrel bets on dice as the damp salt air of the docking bay hangs heavy.', ['The damp salt air of the docking bay.'], ['Kestrel'], 'Kestrel bets on dice')).toBe('the damp salt air of the docking bay');
  });

  it('needs 2 uncommon words in a shared opening', () => {
    // The same four words, but only "turns" is uncommon.
    expect(repeatedPhrase('She turns to the crowd and waves.', ['She turns to the window.'], [])).toBeNull();
    expect(repeatedPhrase('Rain hammers the walkway as Vael waits.', ['Rain hammers the walkway tonight.'], ['Vael'])).toBe('Rain hammers the walkway');
  });

  it("treats curly and straight apostrophes alike, keeps a name's \"'s\" with the name, and reads Hindi's vowel signs", () => {
    expect(repeatedPhrase("Vael doesn't flinch at the shrieking cargo winch.", ['Mira doesn’t flinch at the shrieking cargo winch.'], ['Vael', 'Mira'])).toBe("doesn't flinch at the shrieking cargo winch");
    expect(repeatedPhrase("Kestrel's scar catches the light as sparks fly.", ["Vael's scar catches the light as rain falls."], ['Kestrel', 'Vael'])).toBe('scar catches the light as');
    const hindi = 'बंदरगाह पर बारिश की ठंडी बूंदें गिरती हैं';
    expect(repeatedPhrase(`वेल आती है और ${hindi}`, [`कल रात ${hindi}`], [])).toBe(hindi);
  });

  it('compares a line with a name in another script, but not a line mostly in one written without spaces', () => {
    expect(repeatedPhrase('Mei 梅 waits as the damp salt air of the docking bay hangs heavy.', ['The damp salt air of the docking bay.'], [])).toBe('the damp salt air of the docking bay');
    expect(repeatedPhrase('着陸パッドに雨が激しく打ちつける the damp salt air of the docking bay', ['The damp salt air of the docking bay.'], [])).toBeNull();
  });
});

describe('characterNames', () => {
  it("lists every character's name", () => {
    const db = fresh();
    createPlayer(db, { userId: 'a', characterName: 'Kael Voss', species: 'human', locationId: 'port', now: 0 });
    createPlayer(db, { userId: 'b', characterName: 'Mira', species: 'human', locationId: 'elsewhere', now: 0 });
    expect(characterNames(db).sort()).toEqual(['Kael Voss', 'Mira']);
  });
});

describe('the stronger repeat check (story memory, 2026-12-27)', () => {
  it('a repeated opening image: a distinctive two-word phrase in the first 6 words of the line and of one of the last 6', () => {
    expect(repeatedOpening('The amber light catches his device.', ['The amber light shudders as he leans in.'], [])).toBe('amber light');
    expect(repeatedOpening('A dusty light catches his device.', ['The amber light shudders as he leans in.'], [])).toBeNull();
    expect(repeatedOpening('Kestrel Vane steps in.', ['Kestrel Vane waves.'], ['Kestrel Vane'])).toBeNull();
    // Only openings: the phrase deep in either line doesn't count.
    expect(repeatedOpening('Rain falls on the long walkway, amber light low.', ['The amber light shudders.'], [])).toBeNull(); // words 7 and 8
    // Only the last 6 lines.
    expect(repeatedOpening('The amber light catches him.', ['The amber light shudders.', 'a.', 'b.', 'c.', 'd.', 'e.', 'f.'], [])).toBeNull();
    // The event's own words never count.
    expect(repeatedOpening('The pressure door groans again.', ['The pressure door slams shut.'], [], 'Kes shuts the pressure door.')).toBeNull();
  });

  it("a repeated look: a profile's two-word phrase also in one of the last 3 lines", () => {
    expect(repeatedLook("Kes's brushy tail sways.", ['His brushy tail swept the floor.'], ['Kes: a fox with a brushy tail'], ['Kes'])).toBe('brushy tail');
    expect(repeatedLook("Kes's brushy tail sways.", ['His brushy tail swept the floor.'], ['Kes: a fox'], ['Kes'])).toBeNull();
    expect(repeatedLook("Kes's brushy tail sways.", ['His brushy tail swept the floor.', 'a.', 'b.', 'c.'], ['Kes: a fox with a brushy tail'], ['Kes'])).toBeNull();
  });

  it('repetition: the phrase check first, then the opening, then the look', () => {
    const earlier = ['The amber light shudders while the damp salt air of the docking bay rolls in.'];
    expect(repetition('Vael arrives as the damp salt air of the docking bay hangs heavy.', earlier, ['Vael'], '', [])).toBe('the damp salt air of the docking bay');
    expect(repetition('The amber light catches Vael.', earlier, ['Vael'], '', [])).toBe('amber light');
    expect(repetition("Kes's brushy tail sways.", ['His brushy tail swept the floor.'], ['Kes'], '', ['Kes: a brushy tail'])).toBe('brushy tail');
    expect(repetition('Vael arrives, shaking rain from a grey coat.', earlier, ['Vael'], '', [])).toBeNull();
  });
});

describe('handoverClaim: a note that says something changed hands (the paid check, 2026-12-28)', () => {
  it('catches a handover or ownership word with a key, a ship or money, as the folds that slipped wrote them', () => {
    for (const t of [
      'Vael gave Kestrel the key to their ship.',
      'Vael offered Kestrel a ship key, but the game alone tracks possession.',
      "Vael told Kestrel the ship is theirs now.",
      'Doran paid the courier in credits.',
      'Kes owns the shuttle docked outside.',
      'The keycard was handed over to Marrow.',
      'Marrow promised Vael a share of the money.',
    ]) expect(handoverClaim(t), t).toBe(true);
  });

  it('lets ordinary story through: props, looks, a handover of something else, a ship or a key on its own', () => {
    for (const t of [
      'A small mushroom creature appeared between crates.',
      'A creature now hides inside the phone.',
      'Kestrel handed Vael a cup of tea.',
      'The ship docked at dawn.',
      'The key to the old lock was found in the rubble.',
      'The room fell silent as Vael gave a nod.',
      'A brawl broke out at the bar.',
    ]) expect(handoverClaim(t), t).toBe(false);
  });
});
