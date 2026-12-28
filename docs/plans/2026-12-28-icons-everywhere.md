# Icons on every post that changes something: plan

2026-12-28. The user asked: "shuttle departure messages (and possibly some
others) don't have an icon like the summary messages do … check for any others
missing icons too". Then, on the choice between cards and an icon line on the
old plain posts: "yes, build it with cards".

**Why they lacked one:** the bold icon line (`src/lib/changeSummary.ts`, from
2026-12-21) reaches a post only through `sendNarration`'s `summary`. The shuttle
lines (`TransitDeps.announce`) never passed one. The mining finish, a death, a
caught theft, an accusation and an arrest were plain signed lines that
@mentioned players, so they had no card and no icon line.

**Left out on purpose:** roleplay lines, look notices, quiet glance lines and
failed actions, since nothing changes.

## What each post becomes

All of them are narration cards with the bold icon line on top. Names are
escaped. The people the old line @mentioned are still pinged, above the card.

| Post | Icon line (`summarize.*`) | Card line | Pinged |
|---|---|---|---|
| Shuttle leaves (hub) | `🚀 Shuttle → Dest · 2 aboard` (`shuttleDeparts`) | unchanged | — |
| Shuttle in flight (its channel) | `🚀 Shuttle → Dest · lands in 2 min` (`shuttleInFlight`; under a minute: `in 45s`) | unchanged | — |
| Shuttle lands | `🛬 Shuttle from Hub · Kes, Vael` (`shuttleArrives`; a long list is cut, "N aboard" if none fits) | unchanged | — |
| Mining or gathering finishes | `⛏️`/`🌿 Marrow finishes mining · 3× Ferrite Ore · ⬇️ 2× Ferrite Ore left on the ground` (`harvestDone`) | `*Marrow finishes mining and collects 3 Ferrite Ore. …*` | the player |
| Slain by a creature | `💀 Marrow is slain by a Rock Mite · their remains stay here` (`slain`) | `*Marrow is slain by Rock Mite. Their corpse remains.*` | the player |
| Caught stealing | `🚨 Kes is caught robbing Vael · Kes is now wanted` (`caughtStealing`) | `*Kes is caught trying to rob Vael!*` | both |
| Accusation | `⚖️ Kes accuses Vael · Vael is now wanted` (`accuse`) | `*Kes accuses Vael. They are now wanted.*` | both |
| Arrest | `⚖️ Kes apprehends Vael · their remains stay here` (`apprehend`) | `*Kes apprehends the wanted Vael. Their corpse remains where they fell.*` | the apprehender |
| Weather change | `🌧️ Weather → Rain` (`weather`: the condition's emoji, else 🌦️) | unchanged | — |

## How

1. **`changeSummary.ts`** gains the summaries above, each tested with its exact
   text.
2. **`sendNarration`'s `ping`** takes a list as well as one id. All of them are
   mentioned above the card, and only they may be pinged.
   `narrationPayload(db, text, extras)` builds the card message for a sender
   that isn't a channel (`/accuse`'s follow-up).
3. **`PostExtras { summary?, ping? }` in `types.ts`** is taken as an optional
   third argument by:
   - `TransitDeps.announce`;
   - `MiningDeps.announce`, which now sends a card through `sendNarration`;
   - a new optional `MovementDeps.card(channelId, text, extras)`, a card that is
     never narrated by the AI.

   `applyEncounterDeath` uses `card`, falling back to `announce`.
4. **`LawSinks.post(channelId, card: { text, summary, pings })`** sends a card.
   `afterApprehend` posts through it instead of `movement.announce`. `/accuse`'s
   follow-up sends `narrationPayload`.
5. **Weather:** `announceChange` passes the weather summary.
6. **These posts are now scene lines.** Every card is kept for story memory, so
   the narrator knows about a death or an arrest.

**Docs:** both unified docs (the changeSummary list), `tests.md` (a section),
and the user guide's line on the icon summary.
