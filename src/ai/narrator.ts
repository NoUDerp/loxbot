import { getWorldAiName } from '../db/repositories/config.js';
import { getLocation } from '../db/repositories/locations.js';
import { getLocationWeather } from '../db/repositories/locationWeather.js';
import type { Db } from '../types.js';
import type { Completer } from './llmClient.js';
import {
  buildNarrationPrompt,
  consumeNarrationBudget,
  getNarrationPlayerHourly,
  isAiBlocked,
  isNarrationEnabled,
  validateNarration,
  type NarrationRequest,
} from './narration.js';
import { HOUR_MS, RollingQuota } from './throttle.js';

// One quota per server database, so player limits never cross servers.
const playerQuotas = new WeakMap<Db, RollingQuota>();

/** Count one narrated line against a player's hourly limit; false if they're over it. */
function takePlayerQuota(db: Db, userId: string, now: number): boolean {
  let quota = playerQuotas.get(db);
  if (!quota) {
    quota = new RollingQuota(HOUR_MS);
    playerQuotas.set(db, quota);
  }
  return quota.tryTake(userId, getNarrationPlayerHourly(db), now);
}

/** Place, planet and current weather for a location, for the narrator's prompt. */
export function settingFor(db: Db, locationId: string): NarrationRequest['setting'] {
  const loc = getLocation(db, locationId);
  if (!loc) return undefined;
  return { place: loc.name, planet: loc.planet, weather: getLocationWeather(db, locationId)?.condition };
}

/**
 * Ask the world AI to narrate a game line. Returns the validated narration, or
 * null — narration off, no usable client (no key, paused, bot-wide budget spent),
 * the acting player is blocked or over their hourly limit, the server is over
 * today's cap, the call failed, or the reply didn't pass validation — in which
 * case the caller posts its static line. Player limits are checked before the
 * server cap, so one player can't drain it. Never throws. Adapters pass
 * `getCompleter()`; tests pass a stub.
 */
export async function narrate(
  db: Db,
  req: NarrationRequest,
  completer: Completer | null,
  now: number = Date.now(),
): Promise<string | null> {
  try {
    if (!completer || !isNarrationEnabled(db)) return null;
    if (req.actorId) {
      if (isAiBlocked(db, req.actorId)) return null;
      if (!takePlayerQuota(db, req.actorId, now)) return null;
    }
    if (!consumeNarrationBudget(db, now)) return null;
    const { system, user } = buildNarrationPrompt(getWorldAiName(db), req);
    const raw = await completer(system, user);
    return raw ? validateNarration(raw, req) : null;
  } catch (err) {
    console.warn('AI narration skipped:', err);
    return null;
  }
}
