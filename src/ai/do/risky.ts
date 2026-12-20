/**
 * The confirmation every risky `/do` action needs (spec step 4): code-written,
 * saying exactly what will happen, with the numbers from the server's config.
 * Nothing risky runs without the player's 👍 (run.ts).
 */
import { getBalance } from '../../db/repositories/players.js';
import { getFuelItemId, getStealChance, getWantedDurationMs, getWantedFine } from '../../db/repositories/config.js';
import { getStack } from '../../db/repositories/inventoryStacks.js';
import { getRoute } from '../../db/repositories/transitRoutes.js';
import { charterCost } from '../../world/charter.js';
import type { Db } from '../../types.js';
import { GAMBLE_GAMES, gambleProfit } from '../../world/gambling.js';
import { confirmCreditGift } from '../../world/trading.js';
import type { RunnableAction } from './execute.js';
import type { DoScene, ScenePerson } from './scene.js';
import type { ActionName } from './tools.js';

export const RISKY: readonly ActionName[] = ['buy', 'sell', 'give', 'give_credits', 'gamble', 'steal', 'trade', 'accuse', 'apprehend'];

/** How long the other player has to answer a trade. */
export const TRADE_ANSWER_MS = 120_000;

export const GAME_NAME = { coinflip: 'a coin flip', dice: 'a dice roll' } as const;

const counted = (n: number, name: string) => (n > 1 ? `${n}× ${name}` : name);
/** The character, and their player's mention so the asker sees who is meant (a private reply: no one is pinged). */
const who = (p: ScenePerson) => `${p.name} (<@${p.userId}>)`;
const minutes = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m === 1 ? '1 minute' : `${m} minutes`;
};

/** Seconds under two minutes, else minutes. */
const duration = (ms: number) => (ms < 120_000 ? `${Math.max(1, Math.round(ms / 1000))} seconds` : minutes(ms));

/** The question for a risky action, or null for a safe one. */
export function confirmRisky(db: Db, scene: DoScene, run: RunnableAction): string | null {
  switch (run.kind) {
    case 'buy': return `Buy ${run.quantity}× ${run.item} for ${run.quantity * run.unitPrice} credits (${run.unitPrice} each)? You have ${getBalance(db, scene.userId)}.`;
    case 'sell': return `Sell ${run.quantity}× ${run.item} to the shop for ${run.quantity * run.unitPrice} credits (${run.unitPrice} each)?`;
    case 'give': return `Give ${counted(run.item.ref.kind === 'instance' ? 1 : run.quantity, run.item.display)} to ${who(run.person)}? It is theirs to keep.`;
    // The exact amount and what they have (2026-12-20); none named is asked for in words first (runDo).
    case 'give_credits':
      return run.amount === null ? null : confirmCreditGift(run.person.name, run.person.userId, run.amount, getBalance(db, scene.userId));
    case 'gamble': {
      if (run.bet === null) return null;
      const odds = Math.round(1 / GAMBLE_GAMES[run.game].pWin);
      return `Bet ${run.bet} credits on ${GAME_NAME[run.game]}? Win +${gambleProfit(db, run.game, run.bet)} credits, lose ${run.bet} (1 chance in ${odds}).`;
    }
    case 'steal':
      return `Try to steal from ${who(run.person)}? ${Math.round(getStealChance(db) * 100)}% chance. If you're caught you're wanted for ${minutes(getWantedDurationMs(db))} (fine ${getWantedFine(db)} credits), and it's announced in the channel.`;
    case 'accuse':
      return `Accuse ${who(run.person)} of a crime? They become wanted for ${minutes(getWantedDurationMs(db))}, and anyone can then apprehend them, which kills their character. It's announced in the channel.`;
    case 'apprehend':
      return `Apprehend ${who(run.person)}? This kills their character: they wake at the respawn point and their belongings stay here for anyone to take. It's announced in the channel.`;
    // Not a risky kind (nothing can go wrong), but it costs: asked when the game would take it (2026-12-18).
    // The fine is the live one runDo read (review, 2026-12-18); none means no fine can settle it.
    case 'pay_fine': {
      const balance = getBalance(db, scene.userId);
      return run.fine !== undefined && balance >= run.fine ? `Pay your fine of ${run.fine} credits? You have ${balance}. You will no longer be wanted.` : null;
    }
    // Flying their own ship burns fuel (2026-12-18): asked, with the fuel and the time; the ship is known by now.
    case 'charter': {
      const source = getRoute(db, scene.locationId);
      if (!run.ship || !source) return null;
      const { fuel, durationMs } = charterCost(source, run.ship);
      const fuelId = getFuelItemId(db);
      const held = fuelId ? getStack(db, 'player', scene.userId, fuelId)?.quantity ?? 0 : 0;
      const uses = fuel > 0 ? ` It uses ${fuel} fuel (you have ${held})` : ' It uses no fuel';
      return `Fly your ${run.ship.name} to ${run.destination}?${uses} and takes about ${duration(durationMs)}.`;
    }
    // A room's thread and all said in it go; a key lets someone in (2026-12-18).
    case 'room': {
      const name = scene.rooms.owned?.name ?? 'your room';
      // Its name, shown first (2026-12-18, paid check: "open up a private room for us" made a room called "for us").
      if (run.action === 'create') return `Create a private room here called "${run.name}"? Only you, and those you give a key to, can enter it.`;
      if (run.action === 'disband') return `Disband your room "${name}"? Its private thread, and everything said in it, is deleted.`;
      if (run.action === 'key') return `Give ${who(run.person)} a key to your room "${name}"? They can then enter it.`;
      return null;
    }
    case 'trade': {
      const offer = `${run.offer.ref.kind === 'instance' ? 1 : run.offerQuantity}× ${run.offer.display}`;
      return `Offer ${who(run.person)} ${offer} for ${run.wantQuantity}× ${run.want}? They are asked in the channel and have ${minutes(TRADE_ANSWER_MS)} to answer.`;
    }
    default: return null;
  }
}
