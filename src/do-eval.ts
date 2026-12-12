/**
 * Live comparison of AI engines on the `/do` flow — reading → command →
 * reaction → response — writing a side-by-side report. Needs
 * OPENROUTER_API_KEY in .env. Makes paid calls (about a cent for the default
 * set) and stops calling at MAX_SPEND_USD. Runs on an in-memory world only.
 *
 *   npm run do:eval                                  # the default engines
 *   npm run do:eval -- <slug>@<effort> [<slug> ...]  # your own list (`slug@` = no effort setting)
 *   npm run do:eval -- --only steal,hunt --out /tmp/x.md
 *   npm run do:eval -- --facts-only                  # the narrator doesn't see the player's words
 *
 * Reports are dated by the day of the run and never overwrite an existing file.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { requestCompletion, type CompletionResult, type ToolCall } from './ai/llmClient.js';
import { checkNarration, describeCall, DO_TOOLS, gradeReading, interpreterPrompt, narratorPrompt } from './ai/doEval/prompts.js';
import { ACTOR, NOW, SCENARIOS, sceneFor, worldFor, type Outcome, type Scene, type Scenario } from './ai/doEval/world.js';
import { env } from './lib/env.js';

const MAX_SPEND_USD = 0.5;
const TIMEOUT_MS = 30_000;

interface Engine { label: string; model: string; effort?: string; toolChoice?: 'auto' | 'required' }

const DEFAULT_ENGINES: Engine[] = [
  { label: 'Claude Haiku 5.5 (effort low)', model: 'anthropic/claude-haiku-5.5', effort: 'low' },
  { label: 'DeepSeek V4 Flash (effort none)', model: 'deepseek/deepseek-v4-flash', effort: 'none' },
  { label: 'Mistral Small 3.2', model: 'mistralai/mistral-small-3.2-24b-instruct' },
  { label: 'Gemini 2.5 Flash Lite', model: 'google/gemini-2.5-flash-lite' },
  // With tool_choice 'auto' it writes the call out as text; forced, it makes real calls.
  { label: 'GPT-5 nano (effort minimal, forced tool call)', model: 'openai/gpt-5-nano', effort: 'minimal', toolChoice: 'required' },
  { label: 'Claude Sonnet 5.5 (effort low) — quality reference, ~20× the price', model: 'anthropic/claude-sonnet-5.5', effort: 'low' },
];

interface Prepared { s: Scenario; scene: Scene; outcome?: Outcome }
interface Cell {
  command: { calls?: ToolCall[]; text: string | null; error?: string; finishReason: string | null; ms: number; cost?: number };
  grade: { ok: boolean; note: string };
  response?: { text: string | null; error?: string; ms: number; cost?: number; problems: string[] };
}

const apiKey = env.OPENROUTER_API_KEY;
if (!apiKey) {
  console.error('No OPENROUTER_API_KEY configured — add it to .env and re-run.');
  process.exit(1);
}

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : argv.splice(i, 2)[1];
};
const only = flag('--only')?.split(',');
const toolChoiceFlag = flag('--tool-choice') as 'auto' | 'required' | undefined;
const factsOnly = argv.includes('--facts-only') && argv.splice(argv.indexOf('--facts-only'), 1).length > 0;
const today = new Date().toISOString().slice(0, 10);
/** A report may carry hand-written notes, so a rerun never overwrites one: it takes the next free name. */
function freePath(base: string): string {
  if (!existsSync(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = base.replace(/\.md$/, `-${n}.md`);
    if (!existsSync(candidate)) return candidate;
  }
}
const outPath = freePath(flag('--out') ?? `docs/evals/${today}-do-engines${factsOnly ? '-facts-only' : ''}.md`);
const engines: Engine[] = argv.length
  ? argv.map((a) => {
      const at = a.lastIndexOf('@');
      return { label: a, model: at === -1 ? a : a.slice(0, at), effort: at === -1 ? undefined : a.slice(at + 1) || undefined };
    })
  : DEFAULT_ENGINES;

let spent = 0;
async function call(engine: Engine, system: string, user: string, withTools: boolean): Promise<CompletionResult> {
  if (spent >= MAX_SPEND_USD) return { text: null, finishReason: null, error: { status: null, message: 'spend cap reached — not sent' }, ms: 0 };
  const r = await requestCompletion(
    { apiKey: apiKey!, model: engine.model, reasoningEffort: engine.effort, timeoutMs: TIMEOUT_MS, ...(withTools ? { tools: DO_TOOLS, toolChoice: toolChoiceFlag ?? engine.toolChoice ?? 'auto' } : {}) },
    system,
    user,
  );
  spent += r.usage?.cost ?? 0;
  return r;
}
const errorText = (r: CompletionResult) => (r.error ? `${r.error.status ?? 'network'}: ${r.error.message}` : undefined);

// The reaction is computed once per scenario, by the real game code, so every engine narrates the same result.
const prepared: Prepared[] = [];
for (const s of SCENARIOS.filter((x) => !only || only.includes(x.id))) {
  const db = worldFor(s);
  const scene = sceneFor(db, ACTOR, NOW);
  prepared.push({ s, scene, outcome: s.reaction ? await s.reaction(db) : undefined });
}

async function runEngine(engine: Engine): Promise<Cell[]> {
  const cells: Cell[] = [];
  for (const p of prepared) {
    const ip = interpreterPrompt(p.scene, p.s.text);
    const c = await call(engine, ip.system, ip.user, true);
    const cell: Cell = {
      command: { calls: c.toolCalls, text: c.text, error: errorText(c), finishReason: c.finishReason, ms: c.ms, cost: c.usage?.cost },
      grade: c.error && !c.toolCalls ? { ok: false, note: 'call failed' } : gradeReading(c.toolCalls, c.text, p.s.accept),
    };
    if (p.outcome) {
      const np = narratorPrompt(p.scene, factsOnly ? null : p.s.text, p.outcome);
      const n = await call(engine, np.system, np.user, false);
      cell.response = { text: n.text, error: errorText(n), ms: n.ms, cost: n.usage?.cost, problems: n.text ? checkNarration(n.text, p.outcome.keep) : [] };
    }
    cells.push(cell);
    process.stdout.write(`${engine.model} · ${p.s.id}: ${cell.grade.ok ? 'ok' : 'MISS'}\n`);
  }
  return cells;
}

const results = await Promise.all(engines.map(runEngine));

// ---- report ----
const usd = (n?: number) => (n === undefined ? '—' : n === 0 ? '$0' : `$${n < 0.01 ? n.toPrecision(2) : n.toFixed(3)}`);
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const cellEsc = (t: string) => t.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const sum = (xs: (number | undefined)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);

function interpretationText(cell: Cell): string {
  const calls = cell.command.calls;
  if (calls?.length) return calls.map(describeCall).join(' + ');
  if (cell.command.error) return `⚠️ ${cell.command.error}`;
  return cell.command.text ? `(prose) ${cell.command.text}` : `(nothing; finish_reason: ${cell.command.finishReason ?? 'none'})`;
}

/** What the player sees when there's no game action: the question, the refusal or the roleplay summary. */
function ownWords(cell: Cell): string | null {
  const a = cell.command.calls?.[0]?.args;
  const v = a?.question ?? a?.explanation ?? a?.summary;
  return typeof v === 'string' ? v : cell.command.text;
}

const lines: string[] = [];
const out = (...l: string[]) => lines.push(...l);

out(
  `# /do engine comparison — ${today}${factsOnly ? ' — narrator sees facts only' : ''}`,
  '',
  'Each scenario goes **reading → command → reaction → response**:',
  '',
  "1. **Reading:** the player's words, plus the scene the engine is shown (built from the game state).",
  '2. **Command:** the engine picks one game action (a tool call), asks a question, or calls it roleplay.',
  "3. **Reaction:** the real game code runs the correct action on a test world. It runs **once per scenario** and every engine narrates that same result — even one that misread the request (marked ❌) — so the writing is comparable.",
  '4. **Response:** the engine narrates the result as The Curious (2–3 sentences, ≤70 words), or for a question or refusal, its own words are the response.',
  ...(factsOnly ? ['', "**Facts only:** in this run the narrator is given the game's facts but **not** the player's own words, as the content-safety design requires."] : []),
  '',
  `One sample per cell (models vary from run to run); rerun with \`npm run do:eval\`. Costs are OpenRouter's reported cost. The prompts are a prototype of step 3's. The voice uses only the three-AI lore paragraph — no other lore yet. Tool choice is \`auto\` for every engine except GPT-5 nano, which only makes real tool calls when forced (with \`auto\` it typed the call out as text); Claude Sonnet 5.5 rejects forced tool calls. Output is unedited.`,
  '',
  '## Summary',
  '',
  '| Engine | Right command | Responses with every fact | Responses with no issues | Avg time per /do | Avg cost per /do | Cost per 1,000 /do |',
  '|---|---|---|---|---|---|---|',
);
engines.forEach((e, i) => {
  const cells = results[i];
  const narrated = cells.filter((c) => c.response);
  const kept = narrated.filter((c) => c.response!.text && !c.response!.problems.some((p) => p.startsWith('left out')));
  const clean = narrated.filter((c) => c.response!.text && c.response!.problems.length === 0);
  const avgMs = sum(cells.map((c) => c.command.ms + (c.response?.ms ?? 0))) / cells.length;
  const avgCost = sum(cells.map((c) => (c.command.cost ?? 0) + (c.response?.cost ?? 0))) / cells.length;
  out(`| ${cellEsc(e.label)} | ${cells.filter((c) => c.grade.ok).length} of ${cells.length} | ${kept.length} of ${narrated.length} | ${clean.length} of ${narrated.length} | ${secs(avgMs)} | ${usd(avgCost)} | ${usd(avgCost * 1000)} |`);
});
out('', `Total spent on this run: ${usd(spent)}.`, '');

prepared.forEach((p, si) => {
  const sc = p.scene;
  out(
    `## ${si + 1}. ${p.s.title}`,
    '',
    `*Tests ${p.s.probes}.*`,
    '',
    `**Reading:** ${sc.actor} is at ${sc.place} (${sc.planet}). Here: ${sc.present.join(', ') || 'nobody'}. Paths: ${sc.exits.join(', ')}. ` +
      `Carrying: ${sc.carrying.join(', ') || 'nothing'}, ${sc.credits} credits.` +
      (sc.forSale.length ? ` For sale: ${sc.forSale.join(', ')}.` : '') +
      (sc.creatures.length ? ` Creatures: ${sc.creatures.join(', ')}.` : ''),
    '',
    `> ${p.s.text}`,
    '',
    `Correct command: ${p.s.accept.map((a) => `\`${a.tool}${a.args ? `(${Object.entries(a.args).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ')})` : ''}\``).join(' or ')}`,
    '',
    '**Command**',
    '',
    '| Engine | Command | Right? | Time | Cost |',
    '|---|---|---|---|---|',
  );
  engines.forEach((e, i) => {
    const c = results[i][si];
    out(`| ${cellEsc(e.label)} | \`${cellEsc(interpretationText(c))}\` | ${c.grade.ok ? '✅' : '❌'}${c.grade.note ? ` ${cellEsc(c.grade.note)}` : ''} | ${secs(c.command.ms)} | ${usd(c.command.cost)} |`);
  });
  out('');
  if (p.outcome) {
    out('**Reaction** (real game code; the same for every engine)', '');
    if (p.s.confirm) out(`- First, the game asks (in code, no AI): ${p.s.confirm}`);
    out(...p.outcome.facts.map((f) => `- ${f}`), `- The game's own message today: ${p.outcome.gameLines.map((l) => `\`${l}\``).join(' · ')}`, '');
    out('**Response**', '');
    engines.forEach((e, i) => {
      const r = results[i][si].response!;
      const meta = `${secs(r.ms)}, ${usd(r.cost)}${r.problems.length ? ` — ⚠️ ${r.problems.join('; ')}` : ''}`;
      out(`- **${e.label}** (${meta}):`, `  > ${r.text ?? `⚠️ no narration — ${r.error ?? 'unusable reply'}`}`, '');
    });
  } else {
    out('**Reaction:** none — no game action should run.', '', '**Response** (the engine\'s own words)', '');
    engines.forEach((e, i) => {
      const c = results[i][si];
      out(`- **${e.label}**:`, `  > ${ownWords(c) ?? '⚠️ nothing to show'}`, '');
    });
  }
});

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, lines.join('\n') + '\n');
console.log(`\nWrote ${outPath} · spent ${usd(spent)}`);
