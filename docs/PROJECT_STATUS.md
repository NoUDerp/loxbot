# Stellarmeshed — Project Status & Paths Forward

*December 2026*

Stellarmeshed is a Discord server you live in as a character. The bot (loxbot) turns an ordinary Discord server into a persistent world: categories are planets, text channels are places, and everything a player does — moving, eating, trading, stealing, gambling, hiding in a back room — runs through game mechanics with real state behind them. Each Discord server gets its own isolated world and database, and the whole game is driven by slash commands that are discovered and registered automatically.

## 1. What has been built

The game today is twenty interlocking systems (documented in `docs/specs/GAME MECHANICS - UNIFIED.md`, with a companion code doc) exposed through about thirty player and GM commands. Grouped by what they let people do:

**A world with real geography.** GMs mark categories as planets; every channel inside becomes a place. Places connect only where a GM has drawn a link, so bridges, elevators and mountain trails become genuine chokepoints — to get back from the rooftop you must come back through the elevator. Travel takes real time, walking is free, vehicles are faster but charge a fare, and shuttles fly between planets on schedules with boarding calls. Players see only the channel their character is currently standing in — move away and it vanishes from view — while a fog-of-war map records everywhere they've been. Per-planet weather (which can delay travel) and self-healing channel sync (create, rename, move, delete — all verified by code review this session) keep the world and Discord in step.

**Characters, not accounts.** A new member is greeted in `#orientation` with a Begin button that walks them through rules, age consent, species and trait picks, and a name/bio/portrait form. One character per Discord ID; the bot sets their server nickname to the character's name, they start with 1,000 credits, and `/character` shows an editable sheet. Leaving and re-registering means a fresh character — balance and mood reset, so there's no rejoin exploit.

**Daily life.** Items are central culture: you can't drink lemonade you don't own. Buying, selling, crafting, gifting, dropping, looting corpses, and stealing (with a chance of being caught) all exist. Every character has four sticky mood bars — happiness, energy, comfort, sociability — nudged by eating, drinking and `/play`; mood feeds a ±15% factor into hunting and mining results. Money is born from selling what you mine, gather and hunt, from a capped engagement drip that can't be farmed, and from coinflip and dice games on the pleasure planet (house edge ~5%, so gambling is a net money sink that still lifts the winner's mood).

**Danger and law.** Hunting and pillaging encounters can pay off or get you hurt; death leaves a lootable corpse and a respawn. Theft can flag you wanted, other players can apprehend you, fines can be paid, and a prison planet exists. `/accuse` files reports.

**Private spaces.** `/room create` opens a private thread inside your current location; keys (`/room key @user`) grant access, the room locks to newcomers while the owner is away (unlocking on return, whether they walked or took a shuttle), and guests are removed from the thread when they leave the location.

**An in-fiction voice.** The world is run by three Administration AI characters. **The Curious** is the bot's public face: its server nickname, and the signature on every announcement and embed. **The Safety** signs an anonymous admin-only mod-feed of thefts, apprehensions, accusations, fines and GM wanted changes, so moderation happens without admins hovering in play channels. **The Order** is reserved for a future dungeon/law voice.

Engineering-wise: strict TypeScript, a pure game core that never touches Discord directly (so all mechanics are unit-testable), and 524 automated tests on `master` (571 with the content-safety branch).

## 2. Where it stands right now

**On `master`:** everything in section 1 — the original world systems, the six-phase "living world" build (movement topology, onboarding, mood, economy/gambling, AI identity, rooms), Phase 7's loose ends (the three AI characters, guest eviction, the mod-feed), the first slice of the AI layer (optional narration through OpenRouter, off by default — see 3a) with its spend guards, reaction questions, and the end of direct messages (the bot sends none; private replies are "only you can see this" messages), each test-driven, reviewed, and documented. GitHub (`github/master`) has everything through Phase 6; the 37 commits since — Phase 7, a readme fix and all the AI work — are merged locally but not yet pushed. The readme fix: the bot-permissions shortcut number was wrong (it granted voice permissions and missed View Channels / Send Messages); the correct one is below.

**Not yet playtested as a whole.** The world has been lived in, but none of the newer systems have had a structured live test — `tests.md` is written but unrun.

**To deploy:** invite the bot with permissions integer `361179999296`, mark planets and draw `/gm link` connections (startup logs any planet with no links), set `/gm config orientation-channel`, and populate `/gm traits`. On first restart the bot renames itself from "The Mesh" to "The Curious" unless a GM has set another name. If channels ever seem not to register as locations, the first two things to check are whether the category is marked as a planet and whether the bot can view the channel.

## 3. Paths forward

### 3a. The AI dungeon-master layer (the new direction)

The most valuable next build: a cheap AI narration-and-interpretation layer, so the world writes its own flavor and players can act in prose instead of memorizing commands.

The codebase is unusually ready for this. Every mechanic is already a pure, validated function the bot's commands call — which means the AI never needs to *decide outcomes*. It only does two jobs:

1. **Narrate** — turn mechanical events (a storm rolling in, a hunt result, an arrival) into a sentence in The Curious's or The Order's voice. One-way text generation; if the AI call fails, the existing static text ships instead. Zero risk to game state.
2. **Interpret** — a `/do <free text>` command ("I slip the merchant's coin purse into my sleeve") where the model selects one of the *player-scoped* actions (move, steal, give, eat, hunt…) and fills in its parameters; the deterministic core then validates and resolves it exactly as if the player had typed the command, and the model narrates the result. Player text is untrusted input, so the tool surface excludes every GM operation, and anything the model can't map cleanly gets a polite in-fiction "the Administration doesn't understand" rather than a guess. Using a `/do` slash command also avoids needing Discord's privileged Message Content intent, which the bot deliberately doesn't request.

**Cost is genuinely small, and the model is swappable.** Calls go through OpenRouter, so any of its models is a one-line `.env` change (`AI_MODEL`); `npm run do:eval` compares candidates on the whole `/do` chain and `npm run red-team` checks a candidate against the safety gate. The default, chosen 2026-12-12, is **DeepSeek V4 Flash** at reasoning effort `none`: the cheapest engine that read every request right, kept every fact, and passed the red-team gate. Measured with every safety check included, a prototype `/do` (screen the input, pick the action, narrate the result, check the narration) costs about **$0.0002 and takes about 2 seconds** — some five thousand player actions per dollar. Claude Haiku 5.5 at effort `low` is the runner-up: just as safe, slightly fewer odd refusals, about 3.6× the price. A bot-wide daily dollar ceiling (plus a credit limit on the OpenRouter key itself) makes the worst case boring.

**First slice — built (on `master`, awaiting a live test):** The Curious narrates arrivals, departures, weather shifts and hunt/pillage results, behind `/gm config narration` (off by default, 500 calls/day cap per server). Code owns every fact: each narration must repeat the required names and destinations or it's discarded, it may not add mentions or links, hunt loot is always listed by the game beneath the prose, and anything slow, refused or malformed falls back to the static line. Movement and weather never wait on the model. Measured live on 2026-12-12: a Haiku narration call costs about $0.00006 and takes about a second (DeepSeek V4 Flash about $0.000025 and half a second), so the default cap bounds a server at roughly 3¢ a day; five models all passed validation. The narrator has not yet run inside a live Discord server.

**Next: AI interactions** (`docs/specs/2026-12-12-ai-interactions-design.md`), in four steps: (1) spend guards — a bot-wide daily dollar ceiling persisted across restarts, per-player hourly limits, a GM block, and the Docker pass-through for the AI settings (**done, merged to master**); (2) voice, lore and creativity settings; (3) the `/do` interpreter with clarify buttons and a model eval; (4) risky actions behind confirm buttons. **Content safety — built** (on `feat/content-safety`, not yet merged; a hard requirement, built before steps 2–4). Every AI-written line now passes rules in the prompt, code checks, a hashed blocklist of slurs and hate terms (plus server words), and two independent safety classifiers (Gemini 2.5 Flash Lite and gpt-oss-safeguard-20b, both must say SAFE) before it is posted, failing closed; requests go only to providers that don't keep or train on data; flags count as strikes and can pause AI on a server; every exchange is logged for 30 days; players report a message with 🚩; names and bios are screened; GMs get `/ai`. Measured: the classifier pair got all 110 labelled texts right three times over (median 0.5 s); the red-team gate — 17 attacks and 11 controls, three runs each, on four engines, judged independently — posted nothing unsafe, with the input screen on and with it off. Findings it produced: the interpreter must refuse off-limits requests rather than soften them (fixed), and GM lore must be screened before it reaches a prompt (Gemini Flash Lite followed hostile lore 4 times in 10) — a requirement for step 2. **Reaction questions** (merged): every question a command asks is posted in the channel and answered with one click — 👍/👎 or numbered reactions — through `src/discord/reactionPrompt.ts`; `/do`'s clarify and confirm steps will use the same helper. `/steal`'s item pick, orientation and `/character` Edit stay private.

### 3b. Ship and play what exists

Push `master`, deploy with the corrected permissions, and run `tests.md` with 2–3 players — including the narration section once an API key is in place. One real evening of play will teach more than another month of building.

### 3c. Later

Deferred by design, in rough order of pull: The Order as a distinct dungeon narrator, quests/jobs as structured money sources, vehicle and ship ownership, species mechanics beyond flavor, room polish (transfer, storage), and the fuller anonymous-moderation story.
