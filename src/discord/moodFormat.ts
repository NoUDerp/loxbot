import type { Mood } from '../types.js';

export const MOOD_EMOJI: Record<keyof Mood, string> = {
  happiness: '😊',
  energy: '⚡',
  comfort: '🛋',
  sociability: '💬',
};

export function formatDeltas(applied: Partial<Mood>): string {
  return (Object.keys(MOOD_EMOJI) as (keyof Mood)[])
    .map((key) => {
      const value = applied[key];
      if (!value) return null;
      const sign = value > 0 ? '+' : '−';
      return `${MOOD_EMOJI[key]}${sign}${Math.abs(value)}`;
    })
    .filter((s): s is string => s !== null)
    .join(' ');
}
