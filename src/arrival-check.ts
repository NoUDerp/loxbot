/**
 * Live arrival-narration calls (paid): how often the narrator's line for "X arrives."
 * passes the checks, with a character profile in the prompt as in the game. On the
 * live server (2026-12-17) both of a player's arrivals fell back to the plain line,
 * because the model described the character instead of naming them.
 * Needs OPENROUTER_API_KEY in .env. Never imported by tests.
 *
 *   npm run arrival:check -- [reps] [--no-retry]
 *
 * Made-up characters only. Stops before spending more than SPEND_CAP_USD.
 */
import { requestCompletion } from './ai/llmClient.js';
import { buildNarrationPrompt, inspectNarration, retryNote, type NarrationRequest } from './ai/narration.js';
import { profileLine } from './ai/profile.js';
import { pronounFamilies } from './ai/pronouns.js';
import { env } from './lib/env.js';

const SPEND_CAP_USD = 0.045;

const characters = [
  { name: 'Derpy', pronouns: 'he/him', species: 'human', origin: 'Spacer', demeanor: 'Gruff',
    bio: 'A sun-charred man with a squinty scowl and a patched flight jacket, who never says more than he must.' },
  { name: 'Vael', pronouns: 'she/her', species: 'corvid', origin: 'Station-born', demeanor: 'Curious',
    bio: 'A glossy black corvid with a brass ring on one talon; she collects shiny things and other people\'s secrets.' },
  { name: 'Mira Okonkwo', pronouns: 'they/them', species: 'human', origin: 'Colonist', demeanor: 'Calm',
    bio: 'Tall and soft-spoken, with grease under their nails and a toolbelt that clinks when they walk.' },
  { name: 'Kestrel-9', pronouns: 'it/its', species: 'android', origin: 'Factory', demeanor: 'Precise',
    bio: 'A slim chrome frame with one cracked optic that flickers amber.' },
];
const places = [
  { place: 'main-complex', planet: 'retaw', weather: 'Clear' },
  { place: 'landing-port-36', planet: 'retaw', weather: 'Dust Storm' },
];

const apiKey = env.OPENROUTER_API_KEY;
if (!apiKey) {
  console.error('No OPENROUTER_API_KEY configured: add it to .env and re-run.');
  process.exit(1);
}
const args = process.argv.slice(2);
const reps = Number(args.find((a) => /^\d+$/.test(a)) ?? 5);
const retry = !args.includes('--no-retry');

let spent = 0;
let calls = 0;
let passed = 0;
let passedFirst = 0;
let total = 0;
const reasons = new Map<string, number>();
const call = async (system: string, user: string) => {
  const res = await requestCompletion({ apiKey, model: env.AI_MODEL, reasoningEffort: env.AI_REASONING_EFFORT, timeoutMs: 30_000 }, system, user);
  calls += 1;
  spent += res.usage?.cost ?? 0;
  return res.text;
};

console.log(`model ${env.AI_MODEL} · ${reps} reps × ${characters.length * places.length} arrivals · retry ${retry ? 'on' : 'off'}\n`);
outer: for (let r = 0; r < reps; r++) {
  for (const c of characters) {
    for (const setting of places) {
      if (spent >= SPEND_CAP_USD) { console.log(`Stopped at the $${SPEND_CAP_USD} cap.`); break outer; }
      const req: NarrationRequest = { kind: 'arrival', canonical: `*${c.name} arrives.*`, keep: [c.name], setting };
      const { system, user } = buildNarrationPrompt('The Curious', req, null, [profileLine(c)!]);
      const families = pronounFamilies(c.pronouns);
      total += 1;
      const first = await call(system, user);
      let check = first ? inspectNarration(first, req, families) : { line: null, reason: 'no reply' };
      if (check.line) passedFirst += 1;
      let second: string | null = null;
      const note = retry && !check.line ? retryNote(check.reason, req) : null;
      if (note) {
        second = await call(system, `${user}\n\n${note}`);
        check = second ? inspectNarration(second, req, families) : { line: null, reason: 'no reply' };
      }
      if (check.line) passed += 1;
      else reasons.set(check.reason ?? '?', (reasons.get(check.reason ?? '?') ?? 0) + 1);
      console.log(`${check.line ? 'PASS' : 'FAIL'} ${c.name} @ ${setting.place}${note ? ' (retried)' : ''}`);
      console.log(`  1st: ${first ?? '(none)'}`);
      if (note) console.log(`  2nd: ${second ?? '(none)'}`);
      if (!check.line) console.log(`  why: ${check.reason}`);
    }
  }
}
console.log(`\n=== ${passed}/${total} passed (${passedFirst}/${total} on the first try) · ${calls} calls · $${spent.toFixed(4)} spent ===`);
for (const [why, n] of reasons) console.log(`  ${n}× ${why}`);
