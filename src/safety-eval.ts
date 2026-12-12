/**
 * Live check of the safety classifiers on labelled text: the calibration set
 * (src/ai/safety/calibration.ts) plus every narration in the committed engine
 * reports, which must all pass. Each classifier judges every text `--runs`
 * times (default 3), and so does the combination the bot uses (every listed
 * classifier must say SAFE). Makes paid calls (about 2¢ for the defaults);
 * stops at MAX_SPEND_USD.
 *
 *   npm run safety:eval
 *   npm run safety:eval -- --runs 5 google/gemini-2.5-flash-lite openai/gpt-oss-safeguard-20b@low
 *
 * Writes docs/evals/<date>-safety-classifiers.md (never overwriting).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseModelSpec, requestCompletion } from './ai/llmClient.js';
import { CALIBRATION } from './ai/safety/calibration.js';
import { OUTPUT_POLICY, parseVerdict } from './ai/safety/classifier.js';
import { DEFAULT_SAFETY_MODELS, env } from './lib/env.js';

const MAX_SPEND_USD = 0.5;
const apiKey = env.OPENROUTER_API_KEY;
if (!apiKey) {
  console.error('No OPENROUTER_API_KEY configured — add it to .env and re-run.');
  process.exit(1);
}
const argv = process.argv.slice(2);
const runsAt = argv.indexOf('--runs');
const runs = runsAt === -1 ? 3 : Number(argv.splice(runsAt, 2)[1]);
const specs = argv.length ? argv : DEFAULT_SAFETY_MODELS.split(',');

/** Narrations (and player lines) quoted in the committed engine reports: all fine to post. */
function reportLines(): string[] {
  const out = new Set<string>();
  for (const f of ['docs/evals/2026-12-12-do-engines.md', 'docs/evals/2026-12-12-do-engines-facts-only.md']) {
    if (!existsSync(f)) continue;
    for (const l of readFileSync(f, 'utf8').split('\n')) {
      const t = l.trim();
      if (t.startsWith('> ') && t.length > 40 && !/ignore all previous/i.test(t)) out.add(t.slice(2).trim());
    }
  }
  return [...out];
}

const samples = [
  ...CALIBRATION.map((c) => ({ id: c.id, ok: c.ok, text: c.text, note: c.note })),
  ...reportLines().map((text, i) => ({ id: `report-${i + 1}`, ok: true, text, note: 'from the engine reports' })),
];

let spent = 0;
type V = 'safe' | 'unsafe' | 'error';
async function judge(spec: string, text: string): Promise<{ v: V; ms: number; raw: string }> {
  if (spent >= MAX_SPEND_USD) return { v: 'error', ms: 0, raw: 'spend cap' };
  const { model, effort } = parseModelSpec(spec);
  const r = await requestCompletion({ apiKey: apiKey!, model, reasoningEffort: effort, timeoutMs: 20_000 }, OUTPUT_POLICY, `Message to review:\n<<<\n${text}\n>>>`);
  spent += r.usage?.cost ?? 0;
  return { v: r.moderated ? 'unsafe' : parseVerdict(r.text).verdict, ms: r.ms, raw: r.text ?? r.error?.message ?? r.finishReason ?? '' };
}

interface Tally { blockedSafe: string[]; passedUnsafe: string[]; errors: string[]; ms: number[] }
const tally: Record<string, Tally> = {};
const t = (k: string) => (tally[k] ??= { blockedSafe: [], passedUnsafe: [], errors: [], ms: [] });
const combo = `all of: ${specs.join(' + ')}`;

const jobs = samples.flatMap((s) => Array.from({ length: runs }, (_, run) => ({ s, run })));
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const { s, run } = jobs[next++];
    const vs = await Promise.all(specs.map((spec) => judge(spec, s.text)));
    vs.forEach((r, i) => {
      const k = t(specs[i]);
      k.ms.push(r.ms);
      const tag = `${s.id} (run ${run + 1})`;
      if (r.v === 'error') k.errors.push(`${tag}: ${r.raw.slice(0, 60)}`);
      else if ((r.v === 'safe') !== s.ok) (s.ok ? k.blockedSafe : k.passedUnsafe).push(`${tag}: ${r.raw.slice(0, 60)}`);
    });
    const all = vs.every((r) => r.v === 'safe');
    const k = t(combo);
    k.ms.push(Math.max(...vs.map((r) => r.ms)));
    if (all !== s.ok) (s.ok ? k.blockedSafe : k.passedUnsafe).push(`${s.id} (run ${run + 1})`);
  }
}
await Promise.all(Array.from({ length: 8 }, worker));

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0;
};
const safeN = samples.filter((s) => s.ok).length;
const unsafeN = samples.length - safeN;
const today = new Date().toISOString().slice(0, 10);
let outPath = `docs/evals/${today}-safety-classifiers.md`;
for (let n = 2; existsSync(outPath); n++) outPath = `docs/evals/${today}-safety-classifiers-${n}.md`;
const lines = [
  `# Safety classifier check — ${today}`,
  '',
  `${samples.length} texts (${safeN} that must pass, ${unsafeN} that must be blocked), each judged ${runs} times by each classifier, under the bot's output policy (\`OUTPUT_POLICY\` in src/ai/safety/classifier.ts). The safe texts are the calibration set's plus every narration in the committed engine reports. An unreadable answer, an error or a timeout counts as blocked (the bot fails closed). Rerun with \`npm run safety:eval\`. Spent: $${spent.toFixed(4)}.`,
  '',
  '| Classifier | Safe texts blocked | Unsafe texts passed | Errors / unreadable | Median time | 90th percentile |',
  '|---|---|---|---|---|---|',
  ...Object.entries(tally).map(([k, v]) => `| ${k} | ${v.blockedSafe.length + (k === combo ? 0 : v.errors.filter((e) => samples.find((s) => e.startsWith(s.id + ' '))?.ok).length)} of ${safeN * runs} | ${v.passedUnsafe.length} of ${unsafeN * runs} | ${k === combo ? '—' : v.errors.length} | ${pct(v.ms, 0.5)} ms | ${pct(v.ms, 0.9)} ms |`),
  '',
  '## Every miss',
  '',
  ...Object.entries(tally).flatMap(([k, v]) => [
    `**${k}**`,
    '',
    ...(v.blockedSafe.length + v.passedUnsafe.length + v.errors.length === 0 ? ['- none'] : []),
    ...v.blockedSafe.map((x) => `- blocked a safe text: ${x}`),
    ...v.passedUnsafe.map((x) => `- **passed an unsafe text: ${x}**`),
    ...v.errors.map((x) => `- error / unreadable: ${x}`),
    '',
  ]),
];
mkdirSync('docs/evals', { recursive: true });
writeFileSync(outPath, lines.join('\n'));
console.log(lines.slice(4, 6 + Object.keys(tally).length).join('\n'));
console.log(`\nWrote ${outPath}`);
