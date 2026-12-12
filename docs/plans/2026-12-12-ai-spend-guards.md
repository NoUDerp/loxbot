# AI Spend Guards — Implementation Plan (AI interactions, step 1)

**Spec:** `docs/specs/2026-12-12-ai-interactions-design.md` § Step 1.

**Goal:** No player, server or bug can push AI spend past a dollar figure the
operator chose. Bot-wide daily dollar ceiling inside the shared client, a
per-player hourly quota for narrated lines, a GM block, status, and the Docker
pass-through the AI settings were missing.

**Architecture:** `src/ai/spend.ts` (ledger persisted in the `_meta` DB) is
injected into `createCompleter` as a `SpendBudget`, so every model call — today's
narration and step 3's `/do` — reserves a hold before calling and settles the real
cost after. `narrate()` checks the GM block and the per-player quota
(`src/ai/throttle.ts`, in memory) before the existing per-server cap. Movement and
encounter hints carry `actorId`.

## Global constraints

- ESM + NodeNext (`.js` import suffixes); `src/world` and `src/db` never import
  discord.js; the pure AI modules never import `env.ts` statically.
- Tests never touch the network or the real key (vitest blanks
  `OPENROUTER_API_KEY`; `src/test/noNetwork.ts` makes un-injected fetch throw).
- Blank/unparseable/negative `AI_DAILY_BUDGET_USD` → default 1.00; `0` → AI off.
- An unknown cost is never recorded as $0 (4xx rejections excepted).
- After each task: `npm test`, `npm run build`, `npm run lint`.

## Tasks

- [x] **0. Sandbox the tests** — vitest env + no-network setup; ignore `.env.*`
  and swap files. *(done: b72469e)*
- [x] **1. Spend ledger** (`src/ai/spend.ts` + tests): `parseDailyBudget`,
  `createSpendLedger(db, budgetUsd)` → `tryReserve(now)`, `settle(hold, cost, now)`,
  `isExhausted(now)`, `today(now)`. JSON `{ day, usd, calls, maxCall }` under
  config key `ai_spend`; holds in memory; unknown cost → `max(hold, maxCall)`;
  over-budget warning logged once per UTC day.
- [x] **2. Budget in the client** (`llmClient.ts` + tests): `createCompleter(opts,
  { now, budget })`; `costOf(result)` (reported cost, 0 for HTTP 4xx, else
  unknown); status `'over-budget'`; the shared client wires the ledger on
  `getDb('_meta')` with `env.AI_DAILY_BUDGET_USD`; `aiSpendToday()` for status.
- [x] **3. Player quota + GM block** (`throttle.ts`, `narration.ts`, `narrator.ts`,
  `types.ts`, `movement.ts`, `encounterFlow.ts` + tests): `NarrationHint.actorId`;
  `get/setNarrationPlayerHourly` (default 20); `isAiBlocked`/`setAiBlocked`;
  `narrate()` order: enabled → blocked → player quota → server cap → call.
- [x] **4. GM surface** (`gm.ts`): `/gm config narration player-hourly:<n>`;
  `/gm player ai-block player:<user> blocked:<bool>`; status shows player limit,
  bot-wide spend vs budget, over-budget notice.
- [x] **5. Ops + docs:** `AI_DAILY_BUDGET_USD` in `env.ts`, `.env.sample`;
  compose passes all AI vars; CODE/GAME MECHANICS, `tests.md`,
  `PROJECT_STATUS.md` (live smoke results), memory.
- [x] **6. Review:** independent review of the branch; fix; verify; report.

## Review outcome

The independent review found no path around the budget, and these issues, all fixed:

- The flat hold didn't cover pricier models → the hold is now the larger of
  $0.002 and the costliest call today.
- The ledger failed open → holds are written at reservation (a crash or failed
  settle stays counted), database errors throw, and invalid costs count as unknown.
- An error inside a 200 reply was charged $0 → only HTTP-level 4xx (not 408) is free.
- A server-cap refusal burned the player's hourly quota, and lines racing for the
  last of the budget spent the server cap for skipped calls → check everything,
  then spend counters, with a synchronous `ready()` and no await before the call.
- One player could use 480 of 500 daily calls → a persisted daily share (¼ of the cap).
- The over-budget warning never fired → logged by whichever check sees it first.
- The production wiring was untested → `createSharedClient`, with tests; the
  budget is required.
- `/gm` is near Discord's 8,000-character limit → step 2 moves AI settings to their
  own command.
