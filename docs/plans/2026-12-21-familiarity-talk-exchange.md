# Familiarity from Talking and Exchanges Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Familiarity grows from your own messages (+1 per message toward each character in your area, 10 a day per pair), from exchanges scaled by worth (both ways, 1 per 50 credits, 1–12 each, 20 a day per pair), and from looks (unchanged). This replaces "time together" and "doing something together".

**Architecture:** All gains stay in `src/world/familiarity.ts` through its per-source daily-capped `grant`. `noteTalk` is called where in-character messages and posted `/do` lines are handled, and `noteExchange` where gives and trades complete (`src/world/trading.ts`). The old `noteActivity` and `noteInteraction`, their constants and `DoResult.others` are removed.

**Tech Stack:** TypeScript (strict, ESM/NodeNext, `.js` imports), better-sqlite3, Vitest.

**Spec:** `docs/specs/2026-12-21-familiarity-talk-exchange-design.md`

## Global Constraints

- **Talking:** `TALK_GAIN = 1` per message, toward each other active character in the poster's area. `TALK_DAILY = 10` per pair per UTC day. One way: the poster only.
- **Exchanges:** `exchangeGain(worth) = min(12, max(1, floor(worth / 50)))`, both ways. `EXCHANGE_DAILY = 20` per pair per UTC day. No hourly limit and no "active lately" rule.
- **Looks:** `lookGain` and `gainFromLook` are unchanged.
- **Failures:** counting never throws at its caller. Both note functions run in `quietly`.
- **What's kept:** no message text or message IDs. Keys for talk and exchange gains are made from the time.
- **The area:** the place's main area, or a private room's thread. The poster must be in it: `currentRoom(poster)?.thread_id ?? null` equals `getRoom(channelId) ? channelId : null`.
- **Names:** no live players' names in new test lines. Use Marrow, Kes, Vael, Doran or Kestrel.
- **Docs:** every change updates both unified docs, `tests.md` and `docs/USER_GUIDE.md`. Here that also means README and `docs/PRIVACY_POLICY.md`.

## Review Focus

1. **Writing in a locked room's thread** (the poster isn't in that room) → no gain toward those inside. Test in Task 1.
2. **A partly spent day:** with 18 of 20 from exchanges already today, a +12 exchange adds only 2, and the next UTC day starts fresh. Test in Task 1.
3. **Leftover gains:** `together` and `interact` gains recorded earlier today don't eat into the new caps. Test in Task 1.
4. **Worth edge cases:** an item worth 0, a negative value, a stack of many, and a ship worth 1,000,000 all give 1–12. Tests in Tasks 1 and 2.
5. **A failed or refused give or trade,** including one refused for weight, gives nothing. Tests in Task 2 (some already exist and are kept).

---

### Task 1: The new gains in familiarity.ts

**Files:**
- Modify: `src/world/familiarity.ts`
- Test: `src/world/familiarity.test.ts`

**Interfaces:**
- Produces:
  - `export const TALK_GAIN = 1`, `TALK_DAILY = 10`, `EXCHANGE_PER = 50`, `EXCHANGE_MAX = 12`, `EXCHANGE_DAILY = 20`
  - `export const exchangeGain = (worth: number): number`
  - `export function noteTalk(db: Db, userId: string, where: { channelId: string; locationId: string }, now: number): number` returns the total the poster gained.
  - `export function noteExchange(db: Db, a: string, b: string, worth: number, now: number): number` returns what `a` gained.
- `grant` takes `key: string | null`. With `null` there is no repeat check, and the key is `` `${now}.${n}` ``, where `n` is the count of that pair's rows for the source.
- Old `noteActivity`, `noteInteraction`, `TOGETHER_*` and `INTERACT_*` stay until Task 3 removes them.

- [ ] **Step 1: Write the failing tests.** Replace the `time together` and `interactions` describes with `talking` and `exchanges`. Rename `world()`'s characters to Marrow, Vael and Kes.
  - `it('each message adds 1 to how well the poster knows each character in their area, one way; watchers gain nothing')`
    - a, b and c are at the dock.
    - `noteTalk(a, dock)` twice gives `getFamiliarity(a,b) === 2` and `getFamiliarity(a,c) === 2`.
    - `getFamiliarity(b,a) === 0`.
  - `it('counts them whether or not they have written, but not someone elsewhere, in another room, or not active')`
    - b is moved to the bar, c is in room `den` (room created at dock, `enterRoomPresence(c,'den')`) and d is retired.
    - `noteTalk(a, dock)` gives all three 0.
  - `it("a line in a room's thread counts toward those in that room, only if the poster is in it (review focus 1)")`
    - a posts in `den` without presence and gets 0 toward c. With presence, a gets 1.
  - `it(`at most ${TALK_DAILY} a day per pair; a new UTC day starts fresh`)`
    - 15 talks give 10.
    - The next day at `T + 24*HOUR` gives 11.
  - `it('exchangeGain: 1 per 50 credits, at least 1, at most 12')`
    - `[0, -100, 49, 50, 100, 300, 599, 600, 1_000_000].map(exchangeGain)` equals `[1, 1, 1, 1, 2, 6, 11, 12, 12]`.
  - `it('an exchange counts both ways, with no need to have spoken first, and no hourly limit')`
    - `noteExchange(a,b,100,T)` returns 2 and again 2 at `T+1`. Both directions are 4.
  - `it(`at most ${EXCHANGE_DAILY} a day per pair; a partial day is cut to what is left (review focus 2)`)`
    - Six exchanges of 300 at `T+i`: the returns are `[6,6,6,2,0,0]`.
    - The next day it returns 6.
  - `it("old 'together' and 'interact' gains don't use up the new caps (review focus 3)")`
    - Insert rows with source `together` and `interact` for today (points 9 and 6).
    - `noteTalk` still adds 1, and `noteExchange(…,600)` adds 12.
  - `it('not for a character who left meanwhile')` is kept, ported: retire a and forget. `noteExchange(a,b,600)` returns 0 and leaves no rows.
  - `it('a database failure is logged, never thrown')`
    - `DROP TABLE familiarity_gains`.
    - `noteTalk` doesn't throw and returns 0. `noteExchange` returns 0. `console.warn` was called.
  - **Ported to the new functions:** in `forgets a character both ways`, `noteTalk` replaces `noteActivity`. In `forgets … after two days`, the setup uses `noteTalk(a)` and `noteTalk(b)`, and the final knowing check expects 1.

- [ ] **Step 2:** Run `npx vitest run src/world/familiarity.test.ts`. Expected: FAIL (`noteTalk` is not exported).

- [ ] **Step 3: Implement.**
  - Add the constants, `exchangeGain`, `noteTalk` and `noteExchange` to `src/world/familiarity.ts`, and make `grant`'s key nullable.
  - `noteTalk`:
    - Checks `activeAt(poster, locationId)` and that the poster is in the area.
    - Gets the others from `SELECT user_id FROM players WHERE state='active' AND current_location_id=? AND user_id<>?`, filtered to the same area.
    - For each, `grant(poster→other, 'talk', null, TALK_GAIN, TALK_DAILY)`, all in one transaction, inside `quietly`.
  - `noteExchange`:
    - Checks `a !== b`, that a is active, and `activeAt(b, a's place)`.
    - Then grants both ways with `grantPair` (source `exchange`, key `null`), inside `quietly`.

- [ ] **Step 4:** Run `npx vitest run src/world/familiarity.test.ts`. Expected: PASS.

- [ ] **Step 5:** Commit: `feat(familiarity): gains from your own messages and from exchanges by worth`.

### Task 2: Gives and trades count their worth

**Files:**
- Modify: `src/world/trading.ts`
- Test: `src/world/tradingGive.test.ts`, `src/world/tradingTrade.test.ts`, `src/world/handover.test.ts`, `src/ai/do/giveCredits.test.ts`

**Interfaces:**
- Consumes: `noteExchange` and `exchangeGain` from Task 1.
- Produces: `export function tradeItemWorth(db: Db, ref: TradeItem): number`.
  - A stack is `item_defs.value × qty`. An instance is its def's value. A missing def is 0.
  - It's called **before** the move, since an instance's def doesn't change.

- [ ] **Step 1: Write the failing tests.**
  - **tradingGive:** replace the "if the other was around lately" test with `it('a give counts its worth, both ways, even to someone who hasn't written (2026-12-21)')`.
    - Define `ore` at value 100 and give 3 to a.
    - Give 1 → both directions are 2. Give 2 more → both directions are 6.
    - A failed give (qty 5) leaves 6.
  - **tradingGive:** `it('tradeItemWorth: value × quantity; a unique item its value; unknown 0 (review focus 4)')`.
  - **tradingTrade:** the first test expects `exchangeGain(worth of 5 ore + sword)` both ways, using the values defined in the test's `world()`. The refused-trade tests keep expecting 0.
  - **handover:** the weight-refused give still leaves 0. Drop the `noteActivity` setup line, which is no longer needed.
  - **giveCredits.test:** `it('counts as an exchange of its amount, both ways')`.
    - Drop the `noteActivity` line. Giving 600 credits sets Vael→actor to `before + 12`.

- [ ] **Step 2:** Run `npx vitest run src/world/trading*.test.ts src/world/handover.test.ts src/ai/do/giveCredits.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.** In `trading.ts`:
  - `giveOne` computes the worth first, then calls `noteExchange(db, from, to, worth, now)` on success.
  - `giveCredits` calls `noteExchange(…, amount, now)` on success.
  - `executeTrade` sums both sides' worth before the move and calls `noteExchange` after it.
  - Remove the `noteInteraction` import.

- [ ] **Step 4:** Run the Step 2 command. Expected: PASS.

- [ ] **Step 5:** Commit: `feat(familiarity): gives and trades count what they're worth`.

### Task 3: Messages and /do posts count as talk; the old gains go

**Files:**
- Modify: `src/discord/characterPostFlow.ts:265-268`, `src/discord/doFlow.ts:181-189`, `src/ai/do/run.ts` (`DoResult.others`, the `others` and `ownHook` computation), `src/world/familiarity.ts` (remove `noteActivity`, `activity`, `noteInteraction`, `interaction`, `TOGETHER_*` and `INTERACT_*`; keep the `scene_activity` prune and forget)
- Test: `src/discord/characterPostActivity.test.ts`, `src/discord/doFlow.test.ts`, `src/ai/do/run.test.ts:1127-1136`, `src/ai/do/cargo.test.ts:342-350`

**Interfaces:**
- Consumes: `noteTalk` and `TALK_GAIN` from Task 1.

- [ ] **Step 1: Write the failing tests.**
  - **characterPostActivity:**
    - `it('an in-character line counts toward everyone in the area, whether or not they wrote or it is reposted')`: u1 posts and u1→u2 is 1. u2→u1 is 0.
    - Out-of-character, pins and forwards: 0.
    - The room test: u2 in `den` and u1 posting in the dock gives 0. u1 with a key posting in `den` gives 1. Rename the first character to Marrow.
  - **doFlow:**
    - `it('a /do others saw counts as talk toward those in the area; one not posted counts for nothing')`: actor→vael is `TALK_GAIN` and vael→actor is 0.
    - The in-room test expects `TALK_GAIN`. Remove the `noteActivity` setup lines.
  - **run.test:** delete the "lists whom the /do involved" test.
  - **cargo.test:** keep "never read as the person it's named after" by observing the narrator prompt. Execute returns narration facts, and the narrator records its prompt. Doran's profile line must be absent for the first text and present for the second. If Doran has no profile in the cargo world, give him traits first.

- [ ] **Step 2:** Run `npx vitest run src/discord src/ai/do`. Expected: FAIL. `noteActivity` is still called, so the counts are wrong.

- [ ] **Step 3: Implement.**
  - Use `noteTalk` in both callers.
  - Remove `others` and `ownHook` from `run.ts` and `DoResult`.
  - Remove the old functions and constants from `familiarity.ts`, and update its header comment.

- [ ] **Step 4:** Run `npx tsc --noEmit && npx eslint . && npx vitest run --maxWorkers=8`. Expected: all pass.

- [ ] **Step 5:** Commit: `feat(familiarity): your messages and posted /do lines count as talk; time together and doing something together go`.

### Task 4: Docs

**Files:** `docs/specs/GAME MECHANICS - UNIFIED.md` (Knowing them), `docs/specs/CODE MECHANICS - UNIFIED.md` (familiarity.ts and its callers, `DoResult`, the `ownHook` line), `docs/USER_GUIDE.md` ("It grows with…" and Last updated), `README.md` (`/look` line), `docs/PRIVACY_POLICY.md` (gameplay state, and "Wherever the bot can read messages"), `tests.md` (new § 49)

- [ ] **Step 1:** Update each to the spec's numbers and words. The pace is Acquaintance on day 2, Familiar day 3, Well known day 5 and Known inside out day 6. With full trading it's about three days.
- [ ] **Step 2:** Run `npx vitest run src/userGuide.test.ts`. Expected: PASS.
- [ ] **Step 3:** Commit: `docs(familiarity): talking and exchanges`.
