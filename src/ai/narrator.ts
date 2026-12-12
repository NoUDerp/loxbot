import { getWorldAiName } from '../db/repositories/config.js';
import { getLocation } from '../db/repositories/locations.js';
import { getLocationWeather } from '../db/repositories/locationWeather.js';
import type { Db } from '../types.js';
import type { Completer } from './claudeClient.js';
import {
  buildNarrationPrompt,
  consumeNarrationBudget,
  isNarrationEnabled,
  validateNarration,
  type NarrationRequest,
} from './narration.js';

/** Place, planet and current weather for a location, for the narrator's prompt. */
export function settingFor(db: Db, locationId: string): NarrationRequest['setting'] {
  const loc = getLocation(db, locationId);
  if (!loc) return undefined;
  return { place: loc.name, planet: loc.planet, weather: getLocationWeather(db, locationId)?.condition };
}

/**
 * Ask the world AI to narrate a game line. Returns the validated narration, or
 * null — narration off, no API key, over today's budget, the call failed, or the
 * reply didn't pass validation — in which case the caller posts its static line.
 * Never throws. Adapters pass `getCompleter()`; tests pass a stub.
 */
export async function narrate(
  db: Db,
  req: NarrationRequest,
  completer: Completer | null,
  now: number = Date.now(),
): Promise<string | null> {
  try {
    if (!completer || !isNarrationEnabled(db)) return null;
    if (!consumeNarrationBudget(db, now)) return null;
    const { system, user } = buildNarrationPrompt(getWorldAiName(db), req);
    const raw = await completer(system, user);
    return raw ? validateNarration(raw, req) : null;
  } catch (err) {
    console.warn('AI narration skipped:', err);
    return null;
  }
}
