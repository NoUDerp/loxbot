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

// One hourly quota per server database, so player limits never cross servers.
const playerQuotas = new WeakMap<Db, RollingQuota>();

function hourlyQuota(db: Db): RollingQuota {
  let quota = playerQuotas.get(db);
  if (!quota) {
    quota = new RollingQuota(HOUR_MS);
    playerQuotas.set(db, quota);
  }
  return quota;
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
 * the acting player is blocked or over their hourly limit or daily share, the
 * server is over today's cap, the call failed, or the reply didn't pass
 * validation — in which case the caller posts its static line. Nothing is
 * counted against a limit unless the call is actually made. Never throws.
 * Adapters pass `getCompleter()`; tests pass a stub.
 */
export async function narrate(
  db: Db,
  req: NarrationRequest,
  completer: Completer | null,
  now: number = Date.now(),
): Promise<string | null> {
  try {
    if (!completer || !isNarrationEnabled(db)) return null;
    const actor = req.actorId;
    const hourly = getNarrationPlayerHourly(db);
    // Check everything first, then spend the counters. From the ready() check to
    // the call there is no await, so the counters can't be spent on a call the
    // completer then skips.
    if (actor && (isAiBlocked(db, actor) || !hourlyQuota(db).canTake(actor, hourly, now))) return null;
    if (completer.ready && !completer.ready()) return null;
    if (!consumeNarrationBudget(db, now, actor)) return null;
    if (actor) hourlyQuota(db).tryTake(actor, hourly, now);
    const { system, user } = buildNarrationPrompt(getWorldAiName(db), req);
    const raw = await completer(system, user);
    return raw ? validateNarration(raw, req) : null;
  } catch (err) {
    console.warn('AI narration skipped:', err);
    return null;
  }
}
