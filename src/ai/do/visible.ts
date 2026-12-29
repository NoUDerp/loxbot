/**
 * Visible acts (2026-12-19, the user: looking around and looking people over
 * "should be observable role playing events so others can detect them …
 * ideally they won't become annoying"). A `/do` that looks around, looks
 * someone over or checks the character's own things posts a short line, written
 * by code (no AI) — since 2026-12-29 a card of its bold icon line, before that small grey text: the private answer stays private, only the act
 * is shown. At most once per 10 minutes per player, per kind of act, per place;
 * a look at someone counts per person. Lines name no pronoun.
 */
import { plainName } from '../../lib/plainName.js';
import type { Db } from '../../types.js';
import type { CheckWhat } from './tools.js';

export type VisibleAct = { kind: 'look' } | { kind: 'look_at'; target: string } | { kind: 'check'; what: CheckWhat };

export const VISIBLE_EVERY_MS = 10 * 60_000;

const CHECK_LINES: Record<CheckWhat, string> = {
  inventory: 'rummages through a pack',
  credits: 'checks a credit chit',
  map: 'studies a map',
  weather: 'glances at the sky',
  wanted: 'scans the wanted notices',
  cargo: 'looks over a cargo manifest',
};

/** A name as written, never as formatting: no italics broken by a "*", no masked link from "[x](…)". */
export { plainName };
const plain = plainName;

const CHECK_ICONS: Record<CheckWhat, string> = { inventory: '🎒', credits: '💳', map: '🗺️', weather: '🌤️', wanted: '📜', cargo: '📦' };

/**
 * The act as others see it: an icon line, posted as a card of that bold line alone (2026-12-29, the user: "all
 * messages should be in the placard format"; it was a small grey line). `target` is a name for a look at someone.
 */
export function visibleLine(act: VisibleAct, actor: string): string {
  const what = act.kind === 'look' ? 'looks around' : act.kind === 'look_at' ? `looks ${plain(act.target)} over` : CHECK_LINES[act.what];
  const icon = act.kind === 'look' ? '👀' : act.kind === 'look_at' ? '👁️' : CHECK_ICONS[act.what];
  return `${icon} ${plain(actor)} ${what}`;
}

const lastShown = new WeakMap<Db, Map<string, number>>();

/**
 * Whether this act's line may be posted now (and if so, counts it). `target` is
 * the other's id for a look at someone. Kept in memory, as the notice's limit:
 * a restart forgets it.
 */
export function mayShowAct(db: Db, userId: string, locationId: string, act: VisibleAct, now: number): boolean {
  let seen = lastShown.get(db);
  if (!seen) lastShown.set(db, (seen = new Map()));
  for (const [key, at] of seen) if (now - at >= VISIBLE_EVERY_MS) seen.delete(key);
  const kind = act.kind === 'look' ? 'look' : act.kind === 'look_at' ? `look_at:${act.target}` : `check:${act.what}`;
  const key = `${userId}|${locationId}|${kind}`;
  const at = seen.get(key);
  if (at !== undefined && now - at < VISIBLE_EVERY_MS) return false;
  seen.set(key, now);
  return true;
}
