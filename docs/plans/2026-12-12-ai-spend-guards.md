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

- [ ] **0. Sandbox the tests** — vitest env + no-network setup; ignore `.env.*`
  and swap files. *(done: b72469e)*
- [ ] **1. Spend ledger** (`src/ai/spend.ts` + tests): `parseDailyBudget`,
  `createSpendLedger(db, budgetUsd)` → `tryReserve(now)`, `settle(hold, cost, now)`,
  `isExhausted(now)`, `today(now)`. JSON `{ day, usd, calls, maxCall }` under
  config key `ai_spend`; holds in memory; unknown cost → `max(hold, maxCall)`;
  over-budget warning logged once per UTC day.
- [ ] **2. Budget in the client** (`llmClient.ts` + tests): `createCompleter(opts,
  { now, budget })`; `costOf(result)` (reported cost, 0 for HTTP 4xx, else
  unknown); status `'over-budget'`; the shared client wires the ledger on
  `getDb('_meta')` with `env.AI_DAILY_BUDGET_USD`; `aiSpendToday()` for status.
- [ ] **3. Player quota + GM block** (`throttle.ts`, `narration.ts`, `narrator.ts`,
  `types.ts`, `movement.ts`, `encounterFlow.ts` + tests): `NarrationHint.actorId`;
  `get/setNarrationPlayerHourly` (default 20); `isAiBlocked`/`setAiBlocked`;
  `narrate()` order: enabled → blocked → player quota → server cap → call.
- [ ] **4. GM surface** (`gm.ts`): `/gm config narration player-hourly:<n>`;
  `/gm player ai-block player:<user> blocked:<bool>`; status shows player limit,
  bot-wide spend vs budget, over-budget notice.
- [ ] **5. Ops + docs:** `AI_DAILY_BUDGET_USD` in `env.ts`, `.env.sample`;
  compose passes all AI vars; CODE/GAME MECHANICS, `tests.md`,
  `PROJECT_STATUS.md` (live smoke results), memory.
- [ ] **6. Review:** independent review of the branch; fix; verify; report.
