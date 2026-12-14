import { getAiClients, type AiClients } from '../ai/llmClient.js';
import { isNarrationEnabled } from '../ai/narration.js';
import { profileNote, screenProfile } from '../ai/profile.js';
import { classifiersReady } from '../ai/safety/classifier.js';
import { isAiPaused } from '../ai/safety/strikes.js';
import type { Db } from '../types.js';

/** The AI clients, if the narrator can run on this server now (key, budget, classifiers, narration on, not paused); else null. */
async function narratorClients(db: Db, clients: () => Promise<AiClients | null>): Promise<AiClients | null> {
  if (!isNarrationEnabled(db) || isAiPaused(db, Date.now())) return null;
  const ai = await clients().catch(() => null);
  return ai && classifiersReady(ai.safety) ? ai : null;
}

/** The sheet's "Narrator" line, or null when the narrator isn't running here (then the sheet says nothing about it). */
export async function narratorNote(db: Db, userId: string, clients = getAiClients): Promise<string | null> {
  return (await narratorClients(db, clients)) ? profileNote(db, userId) : null;
}

/**
 * After a profile is saved and the sheet shown: screen the new bio now rather
 * than at its first use, then hand back the sheet's note to refresh it with.
 * Never throws; null when the narrator isn't running here.
 */
export async function checkProfileAfterSave(db: Db, userId: string, clients = getAiClients): Promise<string | null> {
  try {
    const ai = await narratorClients(db, clients);
    if (!ai) return null;
    await screenProfile(db, userId, ai.safety);
    return profileNote(db, userId);
  } catch (err) {
    console.warn('Profile check after save skipped:', err);
    return null;
  }
}
