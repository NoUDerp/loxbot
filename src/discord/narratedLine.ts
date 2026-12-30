import { getAiClients } from '../ai/llmClient.js';
import { isNarrationEnabled } from '../ai/narration.js';
import { narrate, settingFor } from '../ai/narrator.js';
import type { Db, NarrationHint } from '../types.js';
import { characterNames } from '../ai/recentLines.js';
import { namesShown } from '../lib/plainName.js';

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
    // The summary is for the post only (2026-12-21): the narrator is never given it.
    const asked: NarrationHint = { ...hint };
    delete asked.summary;
    return await narrate(db, { ...asked, canonical, locationId, setting: settingFor(db, locationId) }, await getAiClients());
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

const channelQueues = new Map<string, Promise<void>>();

/**
 * Post a narratable line. With narration off this is a plain awaited send. With
 * it on, the caller doesn't wait: narrations are generated concurrently but
 * posted in call order per channel, so a slow line can't land after a newer one.
 */
export async function postNarrated(
  db: Db,
  channelId: string,
  canonical: string,
  hint: NarrationHint,
  send: (text: string) => Promise<void>,
  resolveText: typeof narratedOrStatic = narratedOrStatic,
): Promise<void> {
  if (!isNarrationEnabled(db)) {
    await send(canonical);
    return;
  }
  const text = resolveText(db, channelId, canonical, hint);
  const next = (channelQueues.get(channelId) ?? Promise.resolve())
    .then(() => text)
    .then(send)
    .catch(() => {});
  channelQueues.set(channelId, next);
  void next.then(() => {
    if (channelQueues.get(channelId) === next) channelQueues.delete(channelId);
  });
}

/**
 * A narrator's line as posted (review, 2026-12-30): every character's name in it escaped, not only the ones it had to
 * keep. Story memory keeps names as typed, so the narrator may bring in another's ("_K_") and post it as italics.
 */
export function namesInNarration(db: Db, text: string, keep: readonly string[] = []): string {
  return namesShown(text, [...keep, ...characterNames(db)]);
}
