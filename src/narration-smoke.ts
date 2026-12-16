/**
 * Live narration calls, to check the key and compare models before turning
 * narration on. Needs OPENROUTER_API_KEY in .env.
 *
 *   npm run narration:smoke                         # the configured AI_MODEL
 *   npm run narration:smoke -- <slug> [<slug> ...]  # compare OpenRouter models
 *
 * Each slug uses AI_REASONING_EFFORT unless suffixed: `slug@none`, `slug@low`,
 * or a bare `slug@` to send no reasoning setting (accepted values vary by model).
 */
import { LIVE_TIMEOUT_MS, requestCompletion } from './ai/llmClient.js';
import { buildNarrationPrompt, inspectNarration, type NarrationRequest } from './ai/narration.js';
import { env } from './lib/env.js';

const samples: NarrationRequest[] = [
  { kind: 'arrival', canonical: '*Vael arrives.*', keep: ['Vael'],
    setting: { place: 'The Night Market', planet: 'orass', weather: 'Drizzle' } },
  { kind: 'weather', canonical: 'The weather shifts to **Dust Storm** 🌪️.', keep: ['Dust Storm'],
    setting: { place: 'The Dunes', planet: 'kestrel' } },
  { kind: 'encounter', canonical: 'You best the Gravewolf!', keep: ['Gravewolf'],
    setting: { place: 'The Pits', planet: 'kestrel', weather: 'Clear' } },
  // Real locations are stored as slugs, and a departure must repeat the destination verbatim.
  { kind: 'departure', canonical: '*Vael departs for living-quarters.*', keep: ['Vael', 'living-quarters'],
    setting: { place: 'main-complex', planet: 'retaw', weather: 'Clear' } },
];

const apiKey = env.OPENROUTER_API_KEY;
if (!apiKey) {
  console.error('No OPENROUTER_API_KEY configured — add it to .env and re-run.');
  process.exit(1);
}

const args = process.argv.slice(2).length ? process.argv.slice(2) : [env.AI_MODEL];
const summary: string[] = [];
let anyPassed = false;

for (const arg of args) {
  const at = arg.lastIndexOf('@');
  const model = at === -1 ? arg : arg.slice(0, at);
  const effort = at === -1 ? env.AI_REASONING_EFFORT : arg.slice(at + 1) || undefined;
  const label = `${model}@${effort ?? ''}`;
  console.log(`=== ${model} · reasoning effort: ${effort ?? '(model default)'} ===\n`);
  let passed = 0;
  let cost = 0;
  let totalMs = 0;
  for (const req of samples) {
    const { system, user } = buildNarrationPrompt('The Curious', req);
    // A long timeout here, so a slow model shows up as slow rather than as "no reply".
    const res = await requestCompletion(
      { apiKey, model, reasoningEffort: effort, timeoutMs: 30_000 },
      system,
      user,
    );
    totalMs += res.ms;
    cost += res.usage?.cost ?? 0;
    const check = res.text ? inspectNarration(res.text, req, new Set()) : null;
    if (check?.line) passed += 1;
    const slow = res.ms > LIVE_TIMEOUT_MS ? `  ⚠️ over the ${LIVE_TIMEOUT_MS / 1000}s live limit — the bot would fall back` : '';
    const u = res.usage;
    console.log(`[${req.kind}] ${res.ms}ms · finish: ${res.finishReason ?? '-'}${slow}`);
    if (u) {
      console.log(`  tokens:   ${u.promptTokens ?? '?'} in / ${u.completionTokens ?? '?'} out (${u.reasoningTokens ?? 0} reasoning) · $${(u.cost ?? 0).toFixed(6)}`);
    }
    if (res.error) console.log(`  error:    ${res.error.status ?? 'network'} ${res.error.message}`);
    console.log(`  static:   ${req.canonical}`);
    console.log(`  raw:      ${res.text ?? '(no usable reply)'}`);
    console.log(`  posted:   ${check?.line ? `*${check.line}*` : `${req.canonical}   ← fallback${check?.reason ? ` (${check.reason})` : ''}`}\n`);
  }
  if (passed > 0) anyPassed = true;
  const perCall = cost / samples.length;
  summary.push(
    `${label.padEnd(44)} ${passed}/${samples.length} passed · avg ${Math.round(totalMs / samples.length)}ms · ` +
      `$${perCall.toFixed(6)}/call ≈ $${(perCall * 500).toFixed(3)}/day at the 500 cap`,
  );
}

console.log('=== Summary ===');
for (const line of summary) console.log(line);
process.exit(anyPassed ? 0 : 1);
