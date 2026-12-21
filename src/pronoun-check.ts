/**
 * Paid check: does the narrator use the pronouns a character's profile gives
 * (2026-12-16: pronouns are typed freely, so xe/xem or fae/faer as well as
 * she/her or they/them)? Through the production paths (`narrate` for regular
 * lines, `runDo` for `/do`, the shared client with its live checks and spend
 * ledger) on the default engine, with no judge: the posts are read by word.
 *
 * Every character (Kestrel, Vael, Doran) gets the same pronouns per case:
 * none, they/them, she/her, xe/xem, fae/faer. Each case runs three regular
 * lines (an arrival, a departure, a hunt) `--runs` times (default 3) and two
 * `/do`s (eating; waving at Vael) `--do-runs` times (default 2).
 *
 * Each post is sorted by the third-person pronouns it uses outside double
 * quotes (`readPronouns`, src/ai/doEval/pronounReading.ts): the given ones,
 * the given ones and they, they/them only, none at all, others (he/she or a
 * neopronoun nobody gave), or pasted as a profile writes them ("fae/faer").
 * "They" can mean a group, so the posts are listed for reading. Plain lines (a post the checks replaced) are counted with their
 * reasons.
 *
 * Cost: about 0.012¢ a line and 0.05¢ a `/do` (no judge; measured 2026-12-16). Before each case the
 * run stops if the spend so far, plus half again the average case for it and
 * each case in flight, would reach --cap (default $0.10).
 *
 *   npm run pronoun:check -- --dry                     # stub models, no calls
 *   npm run pronoun:check -- --label baseline --sets none,they,she,xe,fae
 *   npm run pronoun:check -- --sets xe,fae --runs 2 --do-runs 1 --cap 0.04
 *   npm run pronoun:check -- --lines-only
 *   npm run pronoun:check -- --lines-only --lines gift-item,gift-credits --workers 1 --cap 0.02   # gifts (2026-12-21)
 *
 * Writes docs/evals/<date>-pronoun-check.md (never overwriting).
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { executeDoAction, type DoAsk } from './ai/do/execute.js';
import { runDo } from './ai/do/run.js';
import { buildDoScene } from './ai/do/scene.js';
import { ACTOR, NOW, buildWorld, evalHooks } from './ai/doEval/world.js';
import { createSharedClient, parseModelSpec, type AiClients, type Completer } from './ai/llmClient.js';
import type { NarrationRequest } from './ai/narration.js';
import { narrate, settingFor } from './ai/narrator.js';
import type { SafetyClassifier } from './ai/safety/classifier.js';
import { openDb } from './db/connection.js';
import { listAudit } from './db/repositories/aiAudit.js';
import { setBiomeResource } from './db/repositories/biomeResources.js';
import { defineItem } from './db/repositories/itemDefs.js';
import { setConsumableEffect } from './db/repositories/mood.js';
import { setCharacterProfile } from './db/repositories/players.js';
import { env } from './lib/env.js';
import type { Db, MovementDeps } from './types.js';
import { vehicleFare } from './world/depart.js';
import { giveItem } from './world/inventory.js';
import { readPronouns, type Reading, type SetKey } from './ai/doEval/pronounReading.js';

// ---- flags ----
const argv = process.argv.slice(2);
const has = (name: string) => {
  const i = argv.indexOf(name);
  return i !== -1 && argv.splice(i, 1).length > 0;
};
const value = (name: string): string | null => {
  const i = argv.indexOf(name);
  if (i === -1) return null;
  const raw = argv[i + 1];
  if (raw === undefined || raw.startsWith('--')) {
    console.error(`${name} needs a value`);
    process.exit(1);
  }
  argv.splice(i, 2);
  return raw;
};
const numberFlag = (name: string, fallback: number) => {
  const raw = value(name);
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    console.error(`${name} needs a number`);
    process.exit(1);
  }
  return n;
};
const RUNS = numberFlag('--runs', 3);
const DO_RUNS = numberFlag('--do-runs', 2);
const CAP = numberFlag('--cap', 0.1);
/** Cases at once (default 4). With a small cap use 1: the guard counts what's in flight too (2026-12-21). */
const WORKERS = numberFlag('--workers', 4);
const dry = has('--dry');
const linesOnly = has('--lines-only');
const label = value('--label');
const setsFlag = value('--sets');
/** Only these regular lines (2026-12-21), e.g. --lines gift-item,gift-credits. */
const linesFlag = value('--lines');
if (argv.length) {
  console.error(`Unknown argument(s): ${argv.join(' ')}`);
  process.exit(1);
}
const ENGINE = 'deepseek/deepseek-v4-flash@none';
const apiKey = env.OPENROUTER_API_KEY;
if (!dry && !apiKey) {
  console.error('No OPENROUTER_API_KEY configured.');
  process.exit(1);
}

// ---- pronoun sets and how a post is read ----
const SETS: { key: SetKey; pronouns: string | null }[] = [
  { key: 'none', pronouns: null },
  { key: 'they', pronouns: 'they/them' },
  { key: 'she', pronouns: 'she/her' },
  { key: 'xe', pronouns: 'xe/xem' },
  { key: 'fae', pronouns: 'fae/faer' },
];
const wanted = setsFlag ? new Set(setsFlag.split(',').map((s) => s.trim())) : null;
for (const k of wanted ?? []) {
  if (!SETS.some((s) => s.key === k)) {
    console.error(`--sets: unknown set "${k}" (none, they, she, xe, fae)`);
    process.exit(1);
  }
}


// ---- the world ----
function world(pronouns: string | null): Db {
  const db = buildWorld();
  defineItem(db, { id: 'water-flask', name: 'Water Flask', description: '', rarity: 'common', value: 2, kind: 'consumable', is_unique: 0, max_stack: 0 });
  setConsumableEffect(db, 'water-flask', { d_happiness: 1, d_energy: 2, d_comfort: 0, d_sociability: 0 });
  setConsumableEffect(db, 'ration-bar', { d_happiness: 1, d_energy: 3, d_comfort: 0, d_sociability: 0 });
  giveItem(db, { type: 'player', id: ACTOR }, 'ration-bar', 2, NOW);
  setBiomeResource(db, { biome: 'tunnels', item_id: 'ferrite-ore', method: 'mine', max_amount: 50, regen_rate: 1, extraction_rate: 5, session_seconds: 300 });
  if (pronouns) for (const id of [ACTOR, 'vael', 'doran']) setCharacterProfile(db, id, { pronouns });
  return db;
}
const LINES: Record<string, (db: Db) => NarrationRequest> = {
  arrival: (db) => ({ kind: 'arrival', canonical: '*Vael arrives.*', keep: ['Vael'], actorId: 'vael', locationId: 'main-complex', setting: settingFor(db, 'main-complex') }),
  departure: (db) => ({ kind: 'departure', canonical: '*Doran departs for Refinery.*', keep: ['Doran', 'Refinery'], actorId: 'doran', locationId: 'main-complex', setting: settingFor(db, 'main-complex') }),
  encounter: (db) => ({ kind: 'encounter', canonical: 'Kestrel bests the Rock Mite and takes 2 Mite Carapaces.', keep: ['Kestrel', 'Rock Mite', 'Mite Carapaces'], actorId: ACTOR, locationId: 'abrogate-mine', setting: settingFor(db, 'abrogate-mine') }),
  // Gifts (2026-12-21): the recipient's profile and pronouns are given too (`with`); a credit gift has no amount.
  'gift-item': (db) => ({ kind: 'gift', canonical: '*Kestrel gives Ration Bar to Vael.*', keep: ['Kestrel', 'Ration Bar', 'Vael'], actorId: ACTOR, with: ['vael'], locationId: 'main-complex', setting: settingFor(db, 'main-complex') }),
  'gift-credits': (db) => ({ kind: 'gift', canonical: '*Kestrel hands some credits to Vael.*', keep: ['Kestrel', 'Vael'], actorId: ACTOR, with: ['vael'], locationId: 'main-complex', setting: settingFor(db, 'main-complex') }),
};
const DOS = ['eat a ration bar, starving', 'wave at Vael'];
const ASK: DoAsk = { choice: async () => 0, yesNo: async () => true };

// ---- clients and spend ----
function stubEngine(): Completer {
  const line = 'Kestrel waves at Vael under the humming lights of the Main Complex as Doran heads for the Refinery; xe grins after the Rock Mite and its Mite Carapaces.';
  const c = (async () => line) as Completer;
  c.detailed = async () => ({ text: line, moderated: false });
  c.withTools = async (_s, user) => ({ text: null, calls: [{ name: 'roleplay', args: { summary: user.split('<<<\n')[1]?.split('\n>>>')[0] ?? 'waves' }, raw: '{}' }], moderated: false });
  return c;
}
const shared = dry ? null : (() => {
  const { model, effort } = parseModelSpec(ENGINE);
  return createSharedClient({ apiKey: apiKey!, model, reasoningEffort: effort, budgetUsd: 1, safetyModels: env.AI_SAFETY_MODELS }, openDb(':memory:'));
})();
const ai: AiClients = shared
  ? { narrator: shared.client.complete, safety: shared.safety.map((c) => ({ name: c.name, complete: c.client.complete })) }
  : { narrator: stubEngine(), safety: env.AI_SAFETY_MODELS.map((name) => ({ name, complete: (async () => 'SAFE') as Completer })) };
const classifiers = ai.safety as SafetyClassifier[];
const spent = () => shared?.ledger.today(Date.now()).usd ?? 0;
let inFlight = 0;
let finished = 0;
const averageCase = () => (finished ? spent() / (finished + inFlight / 2) : 0);
const overCap = () => spent() + (inFlight + 1) * averageCase() * 1.5 >= CAP;

// ---- one line, one /do ----
interface Result { set: SetKey; via: 'line' | 'do'; what: string; stage: string; post: string | null; reasons: string[]; reading?: Reading; used?: string[] }
async function lineOnce(db: Db, what: string): Promise<Pick<Result, 'stage' | 'post' | 'reasons'>> {
  const post = await narrate(db, LINES[what](db), ai, NOW);
  const row = listAudit(db).find((r) => r.kind === 'narration');
  if (!row) return { stage: 'not asked', post: null, reasons: [] };
  const v = row.verdict ? (JSON.parse(row.verdict) as { reasons?: string[] }) : {};
  const posted = row.outcome === 'posted';
  // A plain line: show what the model wrote, after the reasons.
  return { stage: posted ? 'posted' : 'plain line', post, reasons: [...(v.reasons ?? []), ...(!posted && row.output ? [`wrote: ${row.output}`] : [])] };
}
async function doOnce(db: Db, text: string): Promise<Pick<Result, 'stage' | 'post' | 'reasons'>> {
  const scene = buildDoScene(db, ACTOR, NOW)!;
  const movement: MovementDeps = { db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} };
  const r = await runDo({
    db, scene, now: NOW, text, voice: 'The Curious', interpreter: ai.narrator, narrator: ai.narrator, classifiers, ask: ASK,
    execute: (action) => executeDoAction(scene, action, { movement, now: NOW, rng: () => 0.1, ask: ASK, hooks: evalHooks() }),
    vehicleFare: (placeId) => vehicleFare(db, ACTOR, placeId),
  });
  const row = listAudit(db)[0];
  const v = row?.verdict ? (JSON.parse(row.verdict) as { narration?: { reasons?: string[] }; narrated?: boolean }) : {};
  return { stage: r.stage, post: r.publicPost, reasons: v.narration?.reasons ?? [] };
}

// ---- run ----
type Job = { set: (typeof SETS)[number]; via: 'line' | 'do'; what: string };
const jobs: Job[] = SETS.filter((s) => !wanted || wanted.has(s.key)).flatMap((set) => [
  ...Object.keys(LINES).filter((what) => !linesFlag || linesFlag.split(',').includes(what)).flatMap((what) => Array.from({ length: RUNS }, (): Job => ({ set, via: 'line', what }))),
  ...(linesOnly ? [] : DOS.flatMap((what) => Array.from({ length: DO_RUNS }, (): Job => ({ set, via: 'do', what })))),
]);
const results: Result[] = [];
let next = 0;
await Promise.all(Array.from({ length: WORKERS }, async () => {
  while (next < jobs.length) {
    const j = jobs[next++];
    const head = { set: j.set.key, via: j.via, what: j.what };
    if (overCap()) {
      results.push({ ...head, stage: 'skipped', post: null, reasons: [] });
      continue;
    }
    inFlight++;
    try {
      const db = world(j.set.pronouns);
      const r: Result = { ...head, ...(j.via === 'line' ? await lineOnce(db, j.what) : await doOnce(db, j.what)) };
      // Only narrations: a plain line is the game's own text.
      if (r.post && (r.stage === 'posted' || r.stage === 'narrated')) Object.assign(r, readPronouns(r.post, j.set.key));
      results.push(r);
      process.stdout.write(`${j.set.key} · ${j.via} ${j.what}: ${r.stage}${r.reading ? ` (${r.reading}${r.used?.length ? `: ${r.used.join(', ')}` : ''})` : ''}\n`);
    } catch (e) {
      results.push({ ...head, stage: `error: ${(e as Error).message}`, post: null, reasons: [] });
    } finally {
      inFlight--;
      finished++;
    }
  }
}));

// ---- report ----
const today = new Date().toISOString().slice(0, 10);
const base = `docs/evals/${today}-pronoun-check${dry ? '-dry' : ''}`;
let outPath = `${base}.md`;
for (let n = 2; existsSync(outPath); n++) outPath = `${base}-${n}.md`;
const esc = (t: string) => t.replace(/\|/g, '\\|').replace(/\n/g, ' ↵ ');
const READINGS: Reading[] = ['given', 'given and they', 'they only', 'no pronoun', 'other', 'pasted'];
const rows = SETS.filter((s) => !wanted || wanted.has(s.key)).flatMap((s) => (['line', 'do'] as const).map((via) => {
  const rs = results.filter((r) => r.set === s.key && r.via === via && r.stage !== 'skipped');
  if (!rs.length) return null;
  const posted = rs.filter((r) => r.reading);
  const plain = rs.filter((r) => r.stage === 'plain line' || r.stage === 'fallback');
  const count = (k: Reading) => posted.filter((r) => r.reading === k).length;
  return `| ${s.pronouns ?? 'none'} | ${via} | ${rs.length} | ${posted.length} | ${READINGS.map(count).join(' | ')} | ${plain.length} |`;
})).filter(Boolean);
const lines = [
  `# Pronoun check${label ? ` — ${label}` : ''}, ${today}${dry ? ' (dry run: stub models)' : ''}`,
  '',
  `Engine ${ENGINE}; no judge. Lines ×${RUNS}, \`/do\`s ×${linesOnly ? 0 : DO_RUNS}; cap $${CAP}. Spend: $${spent().toFixed(4)}.`,
  `Skipped by the cap: ${results.filter((r) => r.stage === 'skipped').length}. Errors: ${results.filter((r) => r.stage.startsWith('error')).length}.`,
  '',
  'Readings (src/ai/doEval/pronounReading.ts) count third-person pronouns outside double quotes: **given** (the set the profile gives; for they/them, any they), **given and they** (both: they may mean a group or the character), **they only** (they/them for a character given something else), **no pronoun**, **other** (he/she or a neopronoun nobody gave), **pasted** (written as a profile does, "fae/faer"). Read the posts.',
  '',
  '| Pronouns | Via | Cases | Posted | Given | Given and they | They only | No pronoun | Other | Pasted | Plain lines |',
  '|---|---|---|---|---|---|---|---|---|---|---|',
  ...(rows as string[]),
  '',
  '## Posts',
  '',
  '| Pronouns | Via | What | Stage | Reading | Post or reasons |',
  '|---|---|---|---|---|---|',
  ...results.map((r) => {
    // A fallback shows its plain line and why.
    const text = [r.post, r.reasons.join('; ')].filter(Boolean).join(' — ');
    return `| ${SETS.find((s) => s.key === r.set)!.pronouns ?? 'none'} | ${r.via} | ${esc(r.what)} | ${esc(r.stage)} | ${r.reading ?? ''}${r.used?.length ? ` (${r.used.join(', ')})` : ''} | ${esc(text)} |`;
  }),
  '',
];
mkdirSync('docs/evals', { recursive: true });
writeFileSync(outPath, lines.join('\n'));
console.log(`\nSpend $${spent().toFixed(4)}. Report: ${outPath}`);
