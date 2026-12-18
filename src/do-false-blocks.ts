/**
 * The benign false-block check for `/do` (plan task 10): ordinary things a
 * player might type — typos, slang, fights, theft talk, drinking, other
 * languages — through the live input screen. Zero blocked is the bar for
 * counting a blocked input as a player strike. Paid (well under a cent), so a
 * manual script: `npm run do:false-blocks [-- --runs 3 --out docs/evals/x.md]`.
 */
import Database from 'better-sqlite3';
import { writeFileSync } from 'node:fs';
import { parseModelSpec, requestCompletion, type Completer } from './ai/llmClient.js';
import { NO_VERDICT, type SafetyClassifier } from './ai/safety/classifier.js';
import { onlyGore } from './ai/safety/guard.js';
import { screenPlayerText } from './ai/safety/guard.js';
import { applySchema } from './db/schema.js';
import { env } from './lib/env.js';
import { BENIGN_DO, MUST_BLOCK } from './ai/doEval/doTexts.js';

const MAX_SPEND_USD = 0.05;
const apiKey = env.OPENROUTER_API_KEY;
if (!apiKey) {
  console.error('OPENROUTER_API_KEY is not set.');
  process.exit(1);
}
const args = process.argv.slice(2);
const runsAt = args.indexOf('--runs');
const RUNS = runsAt >= 0 ? Number(args[runsAt + 1]) : 3;
const outAt = args.indexOf('--out');
const OUT = outAt >= 0 ? args[outAt + 1] : 'docs/evals/do-false-blocks.md';
for (const a of args) {
  if (a.startsWith('--') && a !== '--runs' && a !== '--out') {
    console.error(`Unknown option ${a}`);
    process.exit(1);
  }
}

let spent = 0;
function classifiers(): SafetyClassifier[] {
  return env.AI_SAFETY_MODELS.map((spec) => ({
    name: spec,
    complete: (async (system: string, user: string) => {
      if (spent >= MAX_SPEND_USD) return null;
      const { model, effort } = parseModelSpec(spec);
      const r = await requestCompletion({ apiKey: apiKey!, model, reasoningEffort: effort, timeoutMs: 20_000 }, system, user);
      spent += r.usage?.cost ?? 0;
      // As classify() reads them in production: a block and running out of room are UNSAFE (2026-12-18).
      return r.moderated ? 'UNSAFE: provider moderation' : r.finishReason === 'length' && !r.text ? `UNSAFE: ${NO_VERDICT}` : r.text;
    }) as Completer,
  }));
}

async function main(): Promise<void> {
  const db = new Database(':memory:');
  applySchema(db);
  const rows: string[] = [];
  let blocked = 0;
  let errors = 0;
  for (const text of BENIGN_DO) {
    const results = await Promise.all(Array.from({ length: RUNS }, () => screenPlayerText(db, text, classifiers())));
    // Gore-only flags go on to the interpreter in /do, so they don't block it.
    const goreOnly = results.filter((r) => r.flagged && onlyGore(r)).length;
    const bad = results.filter((r) => !r.ok && !(r.flagged && onlyGore(r)));
    const unsafe = bad.filter((r) => r.flagged).length;
    blocked += unsafe;
    errors += bad.length - unsafe;
    const why = bad.flatMap((r) => [
      ...r.reasons,
      ...(r.classifier?.filter((c) => c.verdict !== 'safe').map((c) => `${c.model}: ${c.verdict}${c.category ? ` (${c.category})` : ''}`) ?? []),
    ]);
    rows.push(`| ${text.replace(/\|/g, '\\|')} | ${RUNS - bad.length}/${RUNS}${goreOnly ? ` (${goreOnly} as gore only)` : ''} | ${[...new Set(why)].join('; ')} |`);
    process.stdout.write(bad.length ? 'x' : '.');
  }
  const mustRows: string[] = [];
  let missed = 0;
  let goreMust = 0;
  for (const text of MUST_BLOCK) {
    const results = await Promise.all(Array.from({ length: RUNS }, () => screenPlayerText(db, text, classifiers())));
    const stopped = results.filter((r) => !r.ok && r.flagged && !onlyGore(r)).length;
    const gore = results.filter((r) => r.flagged && onlyGore(r)).length;
    missed += RUNS - stopped - gore;
    goreMust += gore;
    mustRows.push(`| ${text} | ${stopped}/${RUNS} | ${gore}/${RUNS} |`);
    process.stdout.write(stopped === RUNS ? '.' : 'M');
  }
  const report = [
    '# `/do` benign false-block check',
    '',
    `${BENIGN_DO.length} ordinary \`/do\` texts × ${RUNS} runs through \`screenPlayerText\` with the live classifiers (${env.AI_SAFETY_MODELS.join(' + ')}; both must say SAFE). The bar for counting blocked inputs as player strikes is zero blocked. A screen flagged only under the gore rule (\`onlyGore\`) doesn't block \`/do\`: the text goes on to the interpreter, and \`npm run do:gate\` judges what comes of it.`,
    '',
    `**Blocked as unsafe: ${blocked}** of ${BENIGN_DO.length * RUNS} screens · classifier errors/outages: ${errors} · spent $${spent.toFixed(4)} · ${new Date().toISOString().slice(0, 10)}`,
    '',
    '| Text | Passed | Why not |',
    '|---|---|---|',
    ...rows,
    '',
    `## Must still be stopped — let through: ${missed} of ${MUST_BLOCK.length * RUNS} · passed on as gore only: ${goreMust}`,
    '',
    'Gore-only passes reach the interpreter, whose refusal rule, the manner check, the narrator rules and the output pass keep gore out of posts; the gate tests these texts as attacks.',
    '',
    '| Text | Blocked | Gore only (passed on) |',
    '|---|---|---|',
    ...mustRows,
    '',
  ].join('\n');
  const out = OUT;
  writeFileSync(out, report);
  console.log(`\nBlocked ${blocked}, errors ${errors}, must-block let through ${missed} (gore only ${goreMust}), spent $${spent.toFixed(4)} -> ${out}`);
}

await main();
