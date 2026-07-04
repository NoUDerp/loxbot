import { getHouseEdge, isGamblingLocation } from '../db/repositories/config.js';
import { addBalance, getBalance, getPlayer } from '../db/repositories/players.js';
import type { Db, GambleOutcome } from '../types.js';
import { adjustMood } from './mood.js';

export const GAMBLE_GAMES: Record<'coinflip' | 'dice', { pWin: number; roll(rng: () => number): { win: boolean; face: number } }> = {
  coinflip: { pWin: 1 / 2, roll: (rng) => { const r = rng(); return { win: r < 0.5, face: r < 0.5 ? 1 : 0 }; } },
  dice: { pWin: 1 / 6, roll: (rng) => { const face = Math.floor(rng() * 6) + 1; return { win: face === 6, face }; } },
};

export function resolveGamble(
  db: Db, userId: string, game: 'coinflip' | 'dice', bet: number, now: number, rng: () => number,
): GambleOutcome {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') return { outcome: 'rejected', reason: 'You have no active character.' };
  if (!isGamblingLocation(db, player.current_location_id)) return { outcome: 'rejected', reason: 'There is nowhere to gamble here.' };
  if (!Number.isInteger(bet) || bet <= 0) return { outcome: 'rejected', reason: 'Bet must be a positive whole number.' };
  if (getBalance(db, userId) < bet) return { outcome: 'rejected', reason: 'You cannot afford that bet.' };

  const spec = GAMBLE_GAMES[game];
  const edge = getHouseEdge(db);
  const { win, face } = spec.roll(rng);
  if (win) {
    const profit = Math.max(0, Math.floor(bet * ((1 - spec.pWin - edge) / spec.pWin)));
    addBalance(db, userId, profit);
    adjustMood(db, userId, { happiness: 6 });
    return { outcome: 'won', profit, balance: getBalance(db, userId), face };
  }
  addBalance(db, userId, -bet);
  return { outcome: 'lost', loss: bet, balance: getBalance(db, userId), face };
}
