import type { Db } from '../../types.js';

/**
 * How the safety code tells a server's moderators something, without the AI
 * modules depending on discord.js. The bot registers a sink on startup that
 * posts to the server's mod-feed as The Safety; until then (and in tests)
 * alerts go nowhere. Alerts carry categories, names and links — never the
 * flagged text itself, so the bot doesn't repost what it just refused.
 */

type Sink = (db: Db, text: string) => Promise<void>;

let sink: Sink | null = null;

export function setSafetyAlertSink(next: Sink | null): void {
  sink = next;
}

/** Best effort; never throws. */
export async function alertMods(db: Db, text: string): Promise<void> {
  try {
    await sink?.(db, text);
  } catch (err) {
    console.warn('Safety alert not delivered:', err);
  }
}
