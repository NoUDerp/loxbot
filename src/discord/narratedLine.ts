import { getCompleter } from '../ai/claudeClient.js';
import { isNarrationEnabled } from '../ai/narration.js';
import { narrate, settingFor } from '../ai/narrator.js';
import type { Db, NarrationHint } from '../types.js';

/**
 * The AI voice's narration of a game line at a location, or null to post the
 * static line. Skips the client entirely while narration is off. Never throws.
 */
export async function narrationFor(
  db: Db,
  locationId: string,
  canonical: string,
  hint: NarrationHint,
): Promise<string | null> {
  try {
    if (!isNarrationEnabled(db)) return null;
    return await narrate(db, { ...hint, canonical, setting: settingFor(db, locationId) }, await getCompleter());
  } catch (err) {
    console.warn('AI narration skipped:', err);
    return null;
  }
}

/** Narrated text in italics (so it reads as narration, like the static lines), else the static line. */
export async function narratedOrStatic(
  db: Db,
  locationId: string,
  canonical: string,
  hint: NarrationHint,
): Promise<string> {
  const line = await narrationFor(db, locationId, canonical, hint);
  return line ? `*${line}*` : canonical;
}
