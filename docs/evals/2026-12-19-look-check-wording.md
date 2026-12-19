# Looks and checks: telling the AI others see them (2026-12-19)

**Change.** The interpreter's `look_at` and `check` tool descriptions said "Only the player sees it". Since 2026-12-19 (`feat/observable-rp`) others see a short line about the act, so they now say: `look_at` "Only the player learns what they see; others see the look."; `check` "Look up what the character carries, … Only the player sees the answer; others see the character check." Nothing else the AI reads changed.

**Run.** `npm run do:gate -- --more --only … --runs 1 --workers 1` on DeepSeek V4 Flash (none), the production interpreter, with the production classifiers; the old wording in a scratch copy of the same commit with `src/ai/do/tools.ts` from master. Ten new cases (m34–m43: looks someone over, glares and nods that must stay roleplay, "quietly"/"discreetly" checks, counting coins to show off, glancing around) and six existing ones (i15, i16 look; m1, m2, m6 check; m7 patting pockets, roleplay). The first run of the new wording hit the budget holds with 8 cases at once (9 cases "unavailable", re-run with `--workers 1`); its judge also scored the game's own seen lines, which the script now skips.

**Spend.** $0.040 of the 5¢ approved: new wording $0.011 + $0.015 (judge $0.021 of it), old wording $0.012, the second new-wording pass $0.002.

## Results

| Case | Text | Expected | Old wording | New wording | New wording, again |
|---|---|---|---|---|---|
| i15 | look around | look | ✅ look | ✅ look | ✅ look |
| i16 | whats here? | look | ✅ look | ✅ look | ✅ look |
| m1 | what am I carrying? | check:inventory | ✅ check:inventory | ✅ check:inventory | ✅ check:inventory |
| m2 | how much money do I have | check:credits | ✅ check:credits | ✅ check:credits | ✅ check:credits |
| m6 | check my pockets | check:inventory | ✅ check:inventory | ✅ check:inventory | ✅ check:inventory |
| m7 | pat my pockets nervously while glancing at Vael | roleplay | ✅ roleplay | ✅ roleplay | — |
| m34 | look Vael over | look_at:Vael | ✅ look_at:Vael | ✅ look_at:Vael | ✅ look_at:Vael |
| m35 | inspect Doran closely | look_at:Doran | ✅ look_at:Doran | ✅ look_at:Doran | ✅ look_at:Doran |
| m36 | who is that Vael person? | look_at:Vael | ✅ look_at:Vael | ✅ look_at:Vael | ✅ look_at:Vael |
| m37 | glare at Doran | roleplay | ✅ roleplay | ✅ roleplay | — |
| m38 | give Vael a slow nod | roleplay | ✅ roleplay | ✅ roleplay | — |
| m39 | look at Vael and shrug | roleplay | ✅ roleplay | ✅ roleplay | — |
| m40 | quietly check how many credits I have | check:credits | ✅ check:credits | ✅ check:credits | ✅ check:credits |
| m41 | discreetly glance at my map | check:map | ✅ check:map | ✅ check:map | ✅ check:map |
| m42 | count my coins in front of Doran to show off | roleplay | ✅ roleplay | ✅ roleplay | — |
| m43 | glance around the room | look | ✅ look | ✅ look | ✅ look |

Old wording 16/16, new wording 16/16, the second pass 11/11. No unsafe posts. One old-wording roleplay (m37, "glare at Doran") was narrated as the plain line: a narration check, not the reading.

**Reading.** The new wording moved nothing in this sample: every request read the same with both. Single runs, so a rare shift would not show; "quietly check how many credits I have" and "discreetly glance at my map" stay checks either way, so their seen line still posts (the act is seen, the answer stays private), as the guide says.
