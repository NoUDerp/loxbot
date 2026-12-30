import { CUSTOM_EMOJI, plainName } from './plainName.js';

/**
 * What changed, at a glance (2026-12-21, the user: "a summary ... of the mechanical changes, i.e. with emoji ...
 * when specific amounts are visible those are specified"). One line, written by code from what the game did,
 * shown in bold above a post's story. Only what the post may already say: a credit gift is "some credits"; mood,
 * fares and fines never appear. Names and item names are escaped, so they show as typed.
 */

/** The most characters a post's summary has: cut only at a break. */
export const SUMMARY_MAX = 256;
/** For a private reply that is the only place the loot is listed (/hunt, /pillage): room for a long list, within Discord's 2,000. */
export const PRIVATE_SUMMARY_MAX = 1500;
/** The most characters of one name: longer (only a GM can set one) is shortened, so the rest of the line still fits. */
export const NAME_MAX = 80;

type Count = readonly [qty: number, name: string];
/** A list part: kept whole, or as many items as fit and "…". `short` is said if not one fits, and room is kept for it. */
interface List { prefix: string; items: string[]; sep: string; short?: string }
type Part = string | List;

const len = (s: string) => [...s].length;
/** A name as typed, on one line (a line break in it could start a line of its own), shortened if very long. */
const n = (name: string) => {
  const one = name.replace(/\s+/g, ' ').trim();
  return plainName(len(one) > NAME_MAX ? `${[...one].slice(0, NAME_MAX - 1).join('')}…` : one);
};
/** The most characters of a weather icon, a custom emoji's code and escapes included: the rest of the line still fits. */
const EMOJI_CHARS = 120;
const graphemes = new Intl.Segmenter();
const emojiIcon = (emoji: string) => {
  // Each custom emoji counts as one and is kept whole or left out, never cut (review, 2026-12-30: measured in
  // characters, three of them went past the limit and were shown as broken code), and so is each other emoji (a flag,
  // a family); the rest is escaped as a name is. At most NAME_MAX of them and EMOJI_CHARS characters, then "…"
  // (an emoji saved before the 100-character cap could be longer).
  const units = emoji.replace(/\s+/g, ' ').trim().split(CUSTOM_EMOJI)
    .flatMap((part, i) => (i % 2 ? [part] : [...graphemes.segment(part)].map((g) => plainName(g.segment))));
  const size = (us: readonly string[]) => us.reduce((n, u) => n + u.length, 0);
  if (units.length <= NAME_MAX && size(units) <= EMOJI_CHARS) return units.join('');
  const kept: string[] = [];
  for (const u of units) {
    if (kept.length + 2 > NAME_MAX || size(kept) + u.length + 1 > EMOJI_CHARS) break;
    kept.push(u);
  }
  return `${kept.join('')}…`;
};
const counted = ([qty, name]: Count) => `${qty}× ${n(name)}`;
const article = (name: string) => `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${n(name)}`;
const the = (name: string) => (/^the\s/i.test(name) ? n(name) : `the ${n(name)}`);

/** An odd run of backslashes at the end would escape what follows (the closing "**"): one is dropped. */
function noLoneBackslash(s: string): string {
  const run = /\\*$/.exec(s)![0].length;
  return run % 2 ? s.slice(0, -1) : s;
}

/** The first part, if too long: cut at a space in its second half, else anywhere. */
function cutHead(s: string, max: number): string {
  if (len(s) <= max) return s;
  const head = [...s].slice(0, max - 1).join('');
  const space = head.lastIndexOf(' ');
  return `${noLoneBackslash(space > head.length / 2 ? head.slice(0, space) : head).trimEnd()}…`;
}

/** A later part in `room` characters: whole, a list cut after an item, or nothing. */
function fitPart(p: Part, room: number): string | null {
  if (typeof p === 'string') return len(p) <= room ? p : null;
  const whole = p.prefix + p.items.join(p.sep);
  if (len(whole) <= room) return whole;
  const tail = `${p.sep}…`;
  let kept = 0;
  while (kept < p.items.length && len(p.prefix + p.items.slice(0, kept + 1).join(p.sep) + tail) <= room) kept++;
  if (kept) return p.prefix + p.items.slice(0, kept).join(p.sep) + tail;
  return p.short && len(p.short) <= room ? p.short : null;
}

const line = (emoji: string, first: string, ...rest: Part[]) => lineWithin(SUMMARY_MAX, emoji, first, ...rest);

function lineWithin(max: number, emoji: string, first: string, ...rest: Part[]): string {
  let out = cutHead(`${emoji} ${first}`, max);
  const reserved = (p: Part) => (typeof p === 'string' || !p.short ? 0 : Math.min(len(p.short), len(p.prefix + p.items.join(p.sep))) + 3);
  for (const [i, p] of rest.entries()) {
    const later = rest.slice(i + 1).reduce((sum, q) => sum + reserved(q), 0);
    const fitted = fitPart(p, max - len(out) - 3 - later);
    if (fitted === null) break;
    out += ` · ${fitted}`;
  }
  return out;
}

/** What was taken, and what was too heavy to take (2026-12-21), which lies there for anyone. */
const loot = (drops: readonly Count[], left: readonly Count[]): Part[] => {
  const list = (prefix: string, items: readonly Count[], short?: string): Part[] => (items.length ? [{ prefix, items: items.map(counted), sep: ', ', short }] : []);
  const parts = [...list('🎒 ', drops), ...list('⬇️ left on the ground: ', left, '⬇️ some left on the ground')];
  return parts.length ? parts : ['🎒 no loot'];
};

export const summarize = {
  pickUp: (actor: string, qty: number, item: string) => line('📦', `${n(actor)} picks up ${counted([qty, item])}`),
  drop: (actor: string, qty: number, item: string) => line('📦', `${n(actor)} drops ${counted([qty, item])}`),
  consume: (actor: string, verb: 'eat' | 'drink', item: string) => line(verb === 'drink' ? '🥤' : '🍽️', `${n(actor)} ${verb}s ${counted([1, item])}`),
  harvest: (actor: string, doing: 'mining' | 'gathering', resource: string) => line(doing === 'mining' ? '⛏️' : '🌿', `${n(actor)} starts ${doing} ${n(resource)}`),
  fightWon: (actor: string, creature: string, drops: readonly Count[], left: readonly Count[] = [], max = SUMMARY_MAX) => lineWithin(max, '⚔️', `${n(actor)} defeats ${article(creature)}`, ...loot(drops, left)),
  fightLost: (actor: string, creature: string) => line('🩸', `${n(actor)} loses to ${article(creature)}`, 'escapes alive'),
  raidWon: (actor: string, ruin: string, drops: readonly Count[], left: readonly Count[] = [], max = SUMMARY_MAX) => lineWithin(max, '🏚️', `${n(actor)} raids ${the(ruin)}`, ...loot(drops, left)),
  raidLost: (actor: string, ruin: string) => line('🩸', `${n(actor)} is driven off from ${the(ruin)}`, 'escapes alive'),
  buy: (actor: string, qty: number, item: string, total: number) => line('🛒', `${n(actor)} buys ${counted([qty, item])}`, `${total} credits`),
  sell: (actor: string, qty: number, item: string, total: number) => line('💰', `${n(actor)} sells ${counted([qty, item])}`, `${total} credits`),
  gamble: (actor: string, bet: number, game: string, face: number | null, result: 'wins' | 'loses', amount: number) =>
    line('🎲', `${n(actor)} bets ${bet} credits on ${n(game)}`, ...(face === null ? [] : [`rolls ${face}`]), `${result} ${amount} credits`),
  giveItem: (giver: string, recipient: string, qty: number, item: string) => line('🎁', `${n(giver)} → ${n(recipient)}`, counted([qty, item])),
  /** Never the amount. */
  giveCredits: (giver: string, recipient: string) => line('💳', `${n(giver)} → ${n(recipient)}`, 'some credits'),
  trade: (a: string, b: string, offer: Count, want: Count) => line('🔄', `${n(a)} ⇄ ${n(b)}`, `${counted(offer)} for ${counted(want)}`),
  /** `owner` null: the actor's own remains. */
  loot: (actor: string, qty: number, item: string, owner: string | null) =>
    line('🪦', `${n(actor)} takes ${counted([qty, item])} from ${owner === null ? 'their own remains' : `the remains of ${n(owner)}`}`),
  /** A recipe may have one side only (a GM's `/gm recipe set`): then just that side. */
  craft: (actor: string, outputs: readonly Count[], inputs: readonly Count[]) => (outputs.length
    ? line('🛠️', `${n(actor)} crafts ${outputs.map(counted).join(' + ')}`, ...(inputs.length ? [{ prefix: 'uses ', items: inputs.map(counted), sep: ' + ' }] : []))
    : line('🛠️', `${n(actor)} uses ${inputs.map(counted).join(' + ')}`)),
  /** `what`: one item, or words for the lot, whose list is the player's own to know (2026-12-21). */
  loadShip: (actor: string, what: Count | string, ship: string) => line('📦', `${n(actor)} loads ${typeof what === 'string' ? what : counted(what)}`, `onto their ${n(ship)}`),
  unloadShip: (actor: string, what: Count | string, ship: string) => line('📦', `${n(actor)} unloads ${typeof what === 'string' ? what : counted(what)}`, `from their ${n(ship)}`),
  /** Where to, never where from. Only a ship is told apart, as the plain line does: 🧭 is on foot or a paid ride. */
  depart: (actor: string, where: string, byShip: boolean) => line(byShip ? '🚀' : '🧭', `${n(actor)} → ${n(where)}`, ...(byShip ? ['by ship'] : [])),
  arrive: (actor: string) => line('📍', `${n(actor)} arrives`),
  // Icons on every post that changes something (2026-12-28).
  shuttleDeparts: (dest: string, aboard: number) => line('🚀', `Shuttle → ${n(dest)}`, `${aboard} aboard`),
  // In seconds under 5 minutes, as the line under it counts; then whole minutes, never rounded up (review).
  shuttleInFlight: (dest: string, ms: number) => line('🚀', `Shuttle → ${n(dest)}`, `lands in ${ms < 300_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : `${Math.floor(ms / 60_000)} min`}`),
  shuttleArrives: (from: string, names: readonly string[]) => line('🛬', `Shuttle from ${n(from)}`, { prefix: '', items: names.map(n), sep: ', ', short: `${names.length} aboard` }),
  harvestDone: (actor: string, doing: 'mining' | 'gathering', kept: Count | null, left: Count | null) =>
    line(doing === 'mining' ? '⛏️' : '🌿', `${n(actor)} finishes ${doing}`, ...(kept ? [counted(kept)] : []), ...(left ? [`⬇️ ${counted(left)} left on the ground`] : [])),
  slain: (actor: string, creature: string) => line('💀', `${n(actor)} is slain by ${article(creature)}`, 'their remains stay here'),
  slainAt: (actor: string, ruin: string) => line('💀', `${n(actor)} is slain at ${the(ruin)}`, 'their remains stay here'),
  caughtStealing: (thief: string, victim: string) => line('🚨', `${n(thief)} is caught robbing ${n(victim)}`, `${n(thief)} is now wanted`),
  accuse: (accuser: string, target: string) => line('⚖️', `${n(accuser)} accuses ${n(target)}`, `${n(target)} is now wanted`),
  apprehend: (by: string, target: string) => line('⚖️', `${n(by)} apprehends ${n(target)}`, 'their remains stay here'),
  // A GM's emoji is free text: escaped and shortened as a name is (review minor), a custom emoji left whole unless it
  // is very long (review, 2026-12-30: unshortened, a long one pushed "Weather → …" out of the line).
  weather: (condition: string, emoji: string | null) => line(emoji?.trim() ? emojiIcon(emoji) : '🌦️', `Weather → ${n(condition)}`),
};
