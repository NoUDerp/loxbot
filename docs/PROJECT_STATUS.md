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

Engineering-wise: strict TypeScript, a pure game core that never touches Discord directly (so all mechanics are unit-testable), and 402 automated tests on the main branch.

## 2. Where it stands right now

**On `master`:** everything in section 1 — the original world systems, the six-phase "living world" build (movement topology, onboarding, mood, economy/gambling, AI identity, rooms), and Phase 7's loose ends (the three AI characters, guest eviction, the mod-feed), each test-driven, independently reviewed, and documented. GitHub has everything through Phase 6; Phase 7 and a readme fix are merged locally but not yet pushed. The readme fix: the bot-permissions shortcut number was wrong (it granted voice permissions and missed View Channels / Send Messages); the correct one is below.

**On the local `feat/ai-narrator` branch (not merged):** the first slice of the AI layer — see 3a.

**Not yet playtested as a whole.** The world has been lived in, but none of the newer systems have had a structured live test — `tests.md` is written but unrun.

**To deploy:** invite the bot with permissions integer `361179999296`, mark planets and draw `/gm link` connections (startup logs any planet with no links), set `/gm config orientation-channel`, and populate `/gm traits`. On first restart the bot renames itself from "The Mesh" to "The Curious" unless a GM has set another name. If channels ever seem not to register as locations, the first two things to check are whether the category is marked as a planet and whether the bot can view the channel.

## 3. Paths forward

### 3a. The AI dungeon-master layer (the new direction)

The most valuable next build: a cheap AI narration-and-interpretation layer, so the world writes its own flavor and players can act in prose instead of memorizing commands.

The codebase is unusually ready for this. Every mechanic is already a pure, validated function the bot's commands call — which means the AI never needs to *decide outcomes*. It only does two jobs:

1. **Narrate** — turn mechanical events (a storm rolling in, a hunt result, an arrival) into a sentence in The Curious's or The Order's voice. One-way text generation; if the AI call fails, the existing static text ships instead. Zero risk to game state.
2. **Interpret** — a `/do <free text>` command ("I slip the merchant's coin purse into my sleeve") where the model selects one of the *player-scoped* actions (move, steal, give, eat, hunt…) and fills in its parameters; the deterministic core then validates and resolves it exactly as if the player had typed the command, and the model narrates the result. Player text is untrusted input, so the tool surface excludes every GM operation, and anything the model can't map cleanly gets a polite in-fiction "the Administration doesn't understand" rather than a guess. Using a `/do` slash command also avoids needing Discord's privileged Message Content intent, which the bot deliberately doesn't request.

**Cost is genuinely small, and the model is swappable.** Calls go through OpenRouter, so any of its models is a one-line `.env` change (`AI_MODEL`), and `npm run narration:smoke -- <slug> <slug> …` compares candidates on real prompts with measured latency and cost. The default is Claude Haiku 5.5 (`anthropic/claude-haiku-5.5`, $0.10 / $0.50 per million input/output tokens); several capable models list for less (e.g. DeepSeek V4 Flash, Mistral Small 3.2, Gemini 2.5 Flash Lite). At Haiku prices a `/do` is two model calls — pick the action, then narrate the result — each sending ~2,000 tokens of world context and returning ~500 tokens (thinking included): 2 × (2,000×$0.0000001 + 500×$0.0000005) ≈ **$0.001 per action**, about a thousand player actions per dollar. A per-guild daily budget cap makes the worst case boring.

**First slice — built (on `feat/ai-narrator`, awaiting a live test):** The Curious narrates arrivals, departures, weather shifts and hunt/pillage results, behind `/gm config narration` (off by default, 500 calls/day cap per server). Code owns every fact: each narration must repeat the required names and destinations or it's discarded, it may not add mentions or links, hunt loot is always listed by the game beneath the prose, and anything slow, refused or malformed falls back to the static line. Movement and weather never wait on the model. A narration call is tiny (~400 tokens in, ~100 out) — on the order of $0.0001 each at Haiku prices, so the default cap bounds a server at roughly 5¢ a day (cheaper models less; the smoke script prints the measured figure). Not yet exercised against a live model, because no `OPENROUTER_API_KEY` is configured; `npm run narration:smoke` does that in one command. The `/do` interpreter is slice two.

### 3b. Ship and play what exists

Push `master`, deploy with the corrected permissions, and run `tests.md` with 2–3 players — including the narration section once an API key is in place. One real evening of play will teach more than another month of building.

### 3c. Later

Deferred by design, in rough order of pull: The Order as a distinct dungeon narrator, quests/jobs as structured money sources, vehicle and ship ownership, species mechanics beyond flavor, room polish (transfer, storage), and the fuller anonymous-moderation story.
