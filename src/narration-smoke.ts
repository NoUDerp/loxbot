/**
 * One live narration call, to check the API key and model before turning
 * narration on: `npm run narration:smoke`. Needs ANTHROPIC_API_KEY in .env.
 */
import Database from 'better-sqlite3';
import { applySchema } from './db/schema.js';
import { getCompleter } from './ai/claudeClient.js';
import { buildNarrationPrompt, validateNarration, type NarrationRequest } from './ai/narration.js';
import { env } from './lib/env.js';

const samples: NarrationRequest[] = [
  { kind: 'arrival', canonical: '*Vael arrives.*', keep: ['Vael'],
    setting: { place: 'The Night Market', planet: 'orass', weather: 'Drizzle' } },
  { kind: 'weather', canonical: 'The weather shifts to **Dust Storm** 🌪️.', keep: ['Dust Storm'],
    setting: { place: 'The Dunes', planet: 'kestrel' } },
  { kind: 'encounter', canonical: 'You best the Gravewolf!', keep: ['Gravewolf'],
    setting: { place: 'The Pits', planet: 'kestrel', weather: 'Clear' } },
];

const completer = await getCompleter();
if (!completer) {
  console.error('No ANTHROPIC_API_KEY configured — add it to .env and re-run.');
  process.exit(1);
}

const db = new Database(':memory:');
applySchema(db);
console.log(`Model: ${env.AI_MODEL}\n`);
let ok = 0;
for (const req of samples) {
  const { system, user } = buildNarrationPrompt('The Curious', req);
  const started = Date.now();
  const raw = await completer(system, user);
  const line = raw ? validateNarration(raw, req) : null;
  if (line) ok += 1;
  console.log(`[${req.kind}] ${Date.now() - started}ms`);
  console.log(`  static:   ${req.canonical}`);
  console.log(`  raw:      ${raw ?? '(no reply — see warnings above)'}`);
  console.log(`  posted:   ${line ? `*${line}*` : `${req.canonical}   ← fallback`}\n`);
}
console.log(`${ok}/${samples.length} narrations passed validation.`);
process.exit(ok > 0 ? 0 : 1);
