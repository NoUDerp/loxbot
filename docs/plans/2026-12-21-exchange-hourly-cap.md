# Exchange Hourly Cap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Familiarity from exchanges (gifts and trades) is capped at 12 per pair in any rolling 60 minutes, on top of the 20-a-day cap. The exchanges themselves are never blocked.

**Architecture:** `grant` in `src/world/familiarity.ts` takes an optional `hourly` cap. It sums that pair's points for the same source with `at > now − 3,600,000`. `noteExchange` passes `EXCHANGE_HOURLY`. Talk and looks pass nothing and are unchanged.

**Tech Stack:** TypeScript, better-sqlite3, Vitest.

**Spec:** `docs/specs/2026-12-21-exchange-hourly-cap-design.md`

## Global Constraints

- `EXCHANGE_HOURLY = 12`, per pair, in the rolling window `at > now - 60 * 60_000`. `EXCHANGE_DAILY = 20` stays.
- The gain is `min(points, daily - today, hourly - lastHour)`.
- Gives and trades always complete as before.

## Review Focus

1. **The window's edge:** a gain exactly 60 minutes ago no longer counts. Test in Task 1.
2. **Both caps at once:** the hourly cap cuts first, then the daily cap. Test in Task 1.
3. **The action still happens** when its familiarity is capped. Test in Task 1 (`tradingGive.test.ts`).

---

### Task 1: The hourly cap

**Files:** `src/world/familiarity.ts`, `src/world/familiarity.test.ts`, `src/world/tradingGive.test.ts`, then the docs: both unified docs, `docs/USER_GUIDE.md`, `tests.md` § 49.

- [ ] **Step 1: Tests in `familiarity.test.ts`.**
  - `it('at most 12 an hour per pair; past the hour it counts again')`
    - `noteExchange(a,b,300,T)` → 6. Then 600 at `T+MIN` → 6, cut. Then 100 at `T+59*MIN` → 0.
    - 600 at `T+HOUR` → 6: the `T` gain is outside the window, but the `T+MIN` gain is still inside.
    - 600 at `T+HOUR+MIN` → 2: the hourly cap would allow 6, but the daily cap leaves only 2.
    - `getFamiliarity(b,a) === 20`.
  - The daily-cap test, spread over hours: 300 at `T + i*HOUR` for i in 0..5 → `[6,6,6,2,0,0]`.
  - `EXCHANGE_HOURLY === 12`.
- [ ] **Step 2: Test in `tradingGive.test.ts`.** `it('past the hourly cap a gift still moves; only the knowing stops')`: `giveCredits` of 600 twice in a minute → both ok, both balances moved, familiarity 12.
- [ ] **Step 3:** Run them. Expected: FAIL.
- [ ] **Step 4: Implement** the `hourly` argument on `grant` and pass it through `grantPair`. Add `export const EXCHANGE_HOURLY = 12`.
- [ ] **Step 5:** Run `npx vitest run src/world` and the full suite. Expected: PASS.
- [ ] **Step 6: Update the docs.**
  - **GAME MECHANICS:** add "12 an hour" to the exchanges row.
  - **CODE MECHANICS:** the `grant` and `noteExchange` entries.
  - **USER_GUIDE:** the exchanges bullet.
  - **tests.md § 49:** "Three gifts of 300 in a row" becomes 6, 6, then 0 within the hour.
- [ ] **Step 7:** Commit.
