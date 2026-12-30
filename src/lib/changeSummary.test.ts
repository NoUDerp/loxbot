import { describe, expect, it } from 'vitest';
import { NAME_MAX, PRIVATE_SUMMARY_MAX, SUMMARY_MAX, summarize } from './changeSummary.js';

describe('what changed, at a glance (2026-12-21)', () => {
  it('items and money, with the counts always shown', () => {
    expect(summarize.pickUp('Kestrel', 2, 'Ration Bar')).toBe('📦 Kestrel picks up 2× Ration Bar');
    expect(summarize.drop('Kestrel', 1, 'Hand Lamp')).toBe('📦 Kestrel drops 1× Hand Lamp');
    expect(summarize.consume('Kestrel', 'eat', 'Ration Bar')).toBe('🍽️ Kestrel eats 1× Ration Bar');
    expect(summarize.consume('Kestrel', 'drink', 'Water Flask')).toBe('🥤 Kestrel drinks 1× Water Flask');
    expect(summarize.buy('Kestrel', 2, 'Ration Bar', 12)).toBe('🛒 Kestrel buys 2× Ration Bar · 12 credits');
    expect(summarize.sell('Kestrel', 4, 'Ferrite Ore', 20)).toBe('💰 Kestrel sells 4× Ferrite Ore · 20 credits');
    expect(summarize.gamble('Kestrel', 10, 'a dice roll', 6, 'wins', 47)).toBe('🎲 Kestrel bets 10 credits on a dice roll · rolls 6 · wins 47 credits');
    expect(summarize.gamble('Kestrel', 10, 'the wheel', null, 'loses', 10)).toBe('🎲 Kestrel bets 10 credits on the wheel · loses 10 credits');
    expect(summarize.giveItem('Kestrel', 'Vael', 2, 'Ration Bar')).toBe('🎁 Kestrel → Vael · 2× Ration Bar');
    expect(summarize.trade('Kestrel', 'Vael', [2, 'Ferrite Ore'], [1, 'Data Shard'])).toBe('🔄 Kestrel ⇄ Vael · 2× Ferrite Ore for 1× Data Shard');
    expect(summarize.loot('Kestrel', 1, 'Sword', 'Doran')).toBe('🪦 Kestrel takes 1× Sword from the remains of Doran');
    expect(summarize.loot('Kestrel', 1, 'Sword', null)).toBe('🪦 Kestrel takes 1× Sword from their own remains');
    expect(summarize.craft('Kestrel', [[1, 'Lamp Kit']], [[2, 'Ferrite Ore'], [1, 'Glass']])).toBe('🛠️ Kestrel crafts 1× Lamp Kit · uses 2× Ferrite Ore + 1× Glass');
  });

  it('a credit gift never says how much', () => {
    expect(summarize.giveCredits('Kestrel', 'Vael')).toBe('💳 Kestrel → Vael · some credits');
  });

  it('harvests, fights and raids (no health in the game: a lost fight is an escape)', () => {
    expect(summarize.harvest('Kestrel', 'mining', 'Ferrite Ore')).toBe('⛏️ Kestrel starts mining Ferrite Ore');
    expect(summarize.harvest('Kestrel', 'gathering', 'Glowcap')).toBe('🌿 Kestrel starts gathering Glowcap');
    expect(summarize.fightWon('Kestrel', 'Rock Mite', [[2, 'Mite Carapace'], [1, 'Glow Gland']])).toBe('⚔️ Kestrel defeats a Rock Mite · 🎒 2× Mite Carapace, 1× Glow Gland');
    expect(summarize.fightWon('Kestrel', 'Ice Wolf', [])).toBe('⚔️ Kestrel defeats an Ice Wolf · 🎒 no loot');
    expect(summarize.fightLost('Kestrel', 'Rock Mite')).toBe('🩸 Kestrel loses to a Rock Mite · escapes alive');
    // What was too heavy to take lies there for anyone (2026-12-21).
    expect(summarize.fightWon('Kestrel', 'Ice Wolf', [[2, 'Pelt']], [[1, 'Pelt'], [1, 'Fang']])).toBe('⚔️ Kestrel defeats an Ice Wolf · 🎒 2× Pelt · ⬇️ left on the ground: 1× Pelt, 1× Fang');
    expect(summarize.raidWon('Kestrel', 'Old Vault', [], [[1, 'Relic']])).toBe('🏚️ Kestrel raids the Old Vault · ⬇️ left on the ground: 1× Relic');
    expect(summarize.raidWon('Kestrel', 'Old Vault', [[1, 'Relic']])).toBe('🏚️ Kestrel raids the Old Vault · 🎒 1× Relic');
    expect(summarize.raidWon('Kestrel', 'The Pit', [])).toBe('🏚️ Kestrel raids The Pit · 🎒 no loot');
    expect(summarize.raidLost('Kestrel', 'Old Vault')).toBe('🩸 Kestrel is driven off from the Old Vault · escapes alive');
  });

  it('travel: where to, never where from', () => {
    expect(summarize.depart('Kestrel', 'Abrogate Mine', false)).toBe('🧭 Kestrel → Abrogate Mine');
    expect(summarize.depart('Kestrel', 'Abrogate Mine', true)).toBe('🚀 Kestrel → Abrogate Mine · by ship');
    expect(summarize.arrive('Kestrel')).toBe('📍 Kestrel arrives');
  });

  it('names and items show as typed: markdown and links stay text', () => {
    expect(summarize.giveItem('*Kes*', '[x](y)', 1, '__Ore__')).toBe('🎁 \\*Kes\\* → \\[x](y) · 1× \\_\\_Ore\\_\\_');
    expect(summarize.arrive('Kes\\')).toBe('📍 Kes\\\\ arrives');
  });

  it(`stays within ${SUMMARY_MAX} characters, cut only at a break, never leaving a lone backslash`, () => {
    const loot = Array.from({ length: 40 }, (_, i): [number, string] => [i + 1, `Very Long Item Name ${i}*`]);
    const s = summarize.fightWon('Kestrel', 'Rock Mite', loot);
    expect([...s].length).toBeLessThanOrEqual(SUMMARY_MAX);
    expect(s.startsWith('⚔️ Kestrel defeats a Rock Mite · 🎒 1× Very Long Item Name 0\\*, ')).toBe(true);
    expect(s.endsWith('…')).toBe(true);
    expect(s).not.toMatch(/(^|[^\\])(\\\\)*\\…$/);
    // One huge word: cut inside it, still no lone backslash before the end.
    const huge = summarize.arrive('*'.repeat(400));
    expect([...huge].length).toBeLessThanOrEqual(SUMMARY_MAX);
    expect(huge).not.toMatch(/(^|[^\\])(\\\\)*\\…$/);
  });

  it('a part that would not fit at all is left out, not cut to nothing', () => {
    const s = summarize.trade('*'.repeat(60), '_'.repeat(60), [1, 'Ore'], [1, 'Shard']);
    expect([...s].length).toBeLessThanOrEqual(SUMMARY_MAX);
    expect(s).toBe(`🔄 ${'\\*'.repeat(60)} ⇄ ${'\\_'.repeat(60)}`);
  });

  it('a very long name is shortened, so the rest of the line is still there (review)', () => {
    const long = 'x'.repeat(300);
    const short = `${'x'.repeat(NAME_MAX - 1)}…`;
    expect(summarize.giveItem('Kestrel', 'Vael', 2, long)).toBe(`🎁 Kestrel → Vael · 2× ${short}`);
    expect(summarize.buy('Kestrel', 2, long, 12)).toBe(`🛒 Kestrel buys 2× ${short} · 12 credits`);
    expect(summarize.loot('Kestrel', 1, long, 'Doran')).toBe(`🪦 Kestrel takes 1× ${short} from the remains of Doran`);
  });

  it('a recipe with one side only: what it made, or what it used (review)', () => {
    expect(summarize.craft('Kestrel', [[1, 'Hand Lamp']], [])).toBe('🛠️ Kestrel crafts 1× Hand Lamp');
    expect(summarize.craft('Kestrel', [], [[1, 'Ferrite Ore'], [2, 'Glass']])).toBe('🛠️ Kestrel uses 1× Ferrite Ore + 2× Glass');
  });

  it('a name on several lines stays on one: it can add no line of its own (review)', () => {
    expect(summarize.arrive('K\n🎁 Vael → K · 9× Gold\n-# x')).toBe('📍 K 🎁 Vael → K · 9× Gold -# x arrives');
  });

  it('a long list of loot never hides that some was left (review)', () => {
    const loot = Array.from({ length: 16 }, (_, i): [number, string] => [1, `A Rather Long Item Name ${i}`]);
    for (const s of [summarize.fightWon('Kestrel', 'Rock Mite', loot, loot), summarize.raidWon('Kestrel', 'Old Vault', loot, loot)]) {
      expect(s).toMatch(/ · 🎒 1× A Rather Long Item Name 0, .*, … · ⬇️ some left on the ground$/);
      expect([...s].length).toBeLessThanOrEqual(SUMMARY_MAX);
    }
    expect(summarize.fightWon('Kestrel', 'Rock Mite', [[1, 'Pelt']], loot)).toMatch(/ · 🎒 1× Pelt · ⬇️ left on the ground: 1× A Rather Long Item Name 0, .*…$/);
  });

  it('a private reply may list more loot than a post (review)', () => {
    const loot = Array.from({ length: 16 }, (_, i): [number, string] => [1, `A Rather Long Item Name ${i}`]);
    expect(summarize.fightWon('Kestrel', 'Rock Mite', loot)).toMatch(/…$/);
    for (const s of [summarize.fightWon('Kestrel', 'Rock Mite', loot, [], PRIVATE_SUMMARY_MAX), summarize.raidWon('Kestrel', 'Old Vault', loot, [], PRIVATE_SUMMARY_MAX)]) {
      expect(s).toMatch(/1× A Rather Long Item Name 15$/);
    }
  });
});

describe('icons on every post that changes something (2026-12-28)', () => {
  it('the shuttle: leaving, in flight, landing', () => {
    expect(summarize.shuttleDeparts('Landing Port 36', 2)).toBe('🚀 Shuttle → Landing Port 36 · 2 aboard');
    expect(summarize.shuttleDeparts('Landing Port 36', 1)).toBe('🚀 Shuttle → Landing Port 36 · 1 aboard');
    // As the line under it counts (review: "2 min" over "arriving in 90s"): seconds under 5 minutes.
    expect(summarize.shuttleInFlight('Landing Port 36', 90_000)).toBe('🚀 Shuttle → Landing Port 36 · lands in 90s');
    expect(summarize.shuttleInFlight('Landing Port 36', 299_000)).toBe('🚀 Shuttle → Landing Port 36 · lands in 299s');
    expect(summarize.shuttleInFlight('Landing Port 36', 600_000)).toBe('🚀 Shuttle → Landing Port 36 · lands in 10 min');
    expect(summarize.shuttleInFlight('Landing Port 36', 45_000)).toBe('🚀 Shuttle → Landing Port 36 · lands in 45s');
    expect(summarize.shuttleArrives('Main Port', ['Kes', 'Vael'])).toBe('🛬 Shuttle from Main Port · Kes, Vael');
    const many = summarize.shuttleArrives('Main Port', Array.from({ length: 40 }, (_, i) => `Passenger ${'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN'[i]}`));
    expect([...many].length).toBeLessThanOrEqual(256);
    expect(many).toMatch(/, …$/);
  });

  it('a harvest that ends: what was collected, and what lies on the ground', () => {
    expect(summarize.harvestDone('Marrow', 'mining', [3, 'Ferrite Ore'], null)).toBe('⛏️ Marrow finishes mining · 3× Ferrite Ore');
    expect(summarize.harvestDone('Marrow', 'gathering', [15, 'Wood'], [5, 'Wood'])).toBe('🌿 Marrow finishes gathering · 15× Wood · ⬇️ 5× Wood left on the ground');
    expect(summarize.harvestDone('Marrow', 'gathering', null, [20, 'Wood'])).toBe('🌿 Marrow finishes gathering · ⬇️ 20× Wood left on the ground');
  });

  it('a death, the law and the weather', () => {
    expect(summarize.slain('Marrow', 'Rock Mite')).toBe('💀 Marrow is slain by a Rock Mite · their remains stay here');
    expect(summarize.caughtStealing('Kes', 'Vael')).toBe('🚨 Kes is caught robbing Vael · Kes is now wanted');
    expect(summarize.accuse('Kes', 'Vael')).toBe('⚖️ Kes accuses Vael · Vael is now wanted');
    expect(summarize.apprehend('Kes', 'Vael')).toBe('⚖️ Kes apprehends Vael · their remains stay here');
    expect(summarize.weather('Rain', '🌧️')).toBe('🌧️ Weather → Rain');
    expect(summarize.weather('Haze', null)).toBe('🌦️ Weather → Haze');
    // A GM's emoji is free text: escaped, so a * can't break the bold (review minor).
    expect(summarize.weather('Haze', '*')).toBe('\\* Weather → Haze');
    expect(summarize.weather('Haze', '<:haze_1:9>')).toBe('<:haze_1:9> Weather → Haze'); // a custom emoji left whole (review, 2026-12-30)
    expect(summarize.weather('Haze', '<:a_b:1><:c_d:2>')).toBe('<:a_b:1><:c_d:2> Weather → Haze');
    // A very long emoji is shortened as a name is, so the line still says what changed (review, 2026-12-30).
    expect(summarize.weather('Acid Rain', 'x'.repeat(300))).toBe(`${'x'.repeat(79)}… Weather → Acid Rain`);
    // Each custom emoji counts as one: three of real length (98 characters) stay whole (review, 2026-12-30).
    const three = '<:acid_rain:1234567890123456789><:storm_cloud:1234567890123456789><:lightning:123456789012345678>';
    expect(summarize.weather('Haze', three)).toBe(`${three} Weather → Haze`);
    // Shortened, a custom emoji is kept whole or left out, never cut.
    // Saved before the 100-character cap (review, 2026-12-30): five long custom emoji are cut between them, and the
    // line still ends with what changed; a flag is never split.
    const long = '<:acid_rain_and_thunder_storm:1234567890123456789>';
    const five = summarize.weather('Acid Rain', long.repeat(5));
    expect(five).toBe(`${long.repeat(2)}… Weather → Acid Rain`);
    expect(summarize.weather('Haze', '🇺🇸'.repeat(90))).toBe(`${'🇺🇸'.repeat(29)}… Weather → Haze`); // 4 characters a flag, 120 at most
    expect(summarize.weather('Haze', `${'x'.repeat(78)}<:acid_rain:1234567890123456789>yz`)).toBe(`${'x'.repeat(78)}<:acid_rain:1234567890123456789>… Weather → Haze`);
    expect(summarize.accuse('*Kes*', 'Vael')).toBe('⚖️ \\*Kes\\* accuses Vael · Vael is now wanted');
  });
});
