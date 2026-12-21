import { describe, expect, it } from 'vitest';
import { SUMMARY_MAX, summarize } from './changeSummary.js';

describe('what changed, at a glance (2026-12-21)', () => {
  it('items and money, with the counts always shown', () => {
    expect(summarize.pickUp('Kestrel', 2, 'Ration Bar')).toBe('📦 Kestrel picks up 2× Ration Bar');
    expect(summarize.drop('Kestrel', 1, 'Hand Lamp')).toBe('📦 Kestrel drops 1× Hand Lamp');
    expect(summarize.consume('Kestrel', 'eat', 'Ration Bar')).toBe('🍽️ Kestrel eats 1× Ration Bar');
    expect(summarize.consume('Kestrel', 'drink', 'Water Flask')).toBe('🥤 Kestrel drinks 1× Water Flask');
    expect(summarize.buy('Kestrel', 2, 'Ration Bar', 12)).toBe('🛒 Kestrel buys 2× Ration Bar · 12 credits');
    expect(summarize.sell('Kestrel', 4, 'Ferrite Ore', 20)).toBe('💰 Kestrel sells 4× Ferrite Ore · 20 credits');
    expect(summarize.gamble('Kestrel', 10, 'dice', 4, 'wins', 10)).toBe('🎲 Kestrel bets 10 credits on dice · rolls 4 · wins 10 credits');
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
    expect(summarize.fightWon('Kestrel', 'Ice Wolf', [])).toBe('⚔️ Kestrel defeats an Ice Wolf · 🎒 nothing of value');
    expect(summarize.fightLost('Kestrel', 'Rock Mite')).toBe('🩸 Kestrel loses to a Rock Mite · escapes alive');
    expect(summarize.raidWon('Kestrel', 'Old Vault', [[1, 'Relic']])).toBe('🏚️ Kestrel raids the Old Vault · 🎒 1× Relic');
    expect(summarize.raidWon('Kestrel', 'The Pit', [])).toBe('🏚️ Kestrel raids The Pit · 🎒 nothing of value');
    expect(summarize.raidLost('Kestrel', 'Old Vault')).toBe('🩸 Kestrel is driven off from the Old Vault · escapes alive');
  });

  it('travel: where to, never where from', () => {
    expect(summarize.depart('Kestrel', 'Abrogate Mine', false)).toBe('🚶 Kestrel → Abrogate Mine');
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
    const s = summarize.trade('K'.repeat(120), 'V'.repeat(120), [1, 'Ore'], [1, 'Shard']);
    expect([...s].length).toBeLessThanOrEqual(SUMMARY_MAX);
    expect(s).toBe(`🔄 ${'K'.repeat(120)} ⇄ ${'V'.repeat(120)}`);
  });
});
