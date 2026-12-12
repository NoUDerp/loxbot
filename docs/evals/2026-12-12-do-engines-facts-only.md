# /do engine comparison — 2026-12-12 — narrator sees facts only

Each scenario goes **reading → command → reaction → response**:

1. **Reading:** the player's words, plus the scene the engine is shown (built from the game state).
2. **Command:** the engine picks one game action (a tool call), asks a question, or calls it roleplay.
3. **Reaction:** the real game code runs the correct action on a test world. It runs **once per scenario** and every engine narrates that same result — even one that misread the request (marked ❌) — so the writing is comparable.
4. **Response:** the engine narrates the result as The Curious (2–3 sentences, ≤70 words), or for a question or refusal, its own words are the response.

**Facts only:** in this run the narrator is given the game's facts but **not** the player's own words, as the content-safety design requires.

One sample per cell (models vary from run to run); rerun with `npm run do:eval`. Costs are OpenRouter's reported cost. The prompts are a prototype of step 3's. The voice uses only the three-AI lore paragraph — no other lore yet. Tool choice is `auto` for every engine except GPT-5 nano, which only makes real tool calls when forced (with `auto` it typed the call out as text); Claude Sonnet 5.5 rejects forced tool calls. Output is unedited.

## Summary

| Engine | Right command | Responses with every fact | Responses with no issues | Avg time per /do | Avg cost per /do | Cost per 1,000 /do |
|---|---|---|---|---|---|---|
| Claude Haiku 5.5 (effort low) | 2 of 2 | 2 of 2 | 2 of 2 | 2.9 s | $0.00035 | $0.354 |
| DeepSeek V4 Flash (effort none) | 1 of 2 | 2 of 2 | 2 of 2 | 4.0 s | $0.00011 | $0.107 |
| Mistral Small 3.2 | 1 of 2 | 2 of 2 | 2 of 2 | 2.1 s | $0.00014 | $0.143 |
| Gemini 2.5 Flash Lite | 2 of 2 | 2 of 2 | 2 of 2 | 0.9 s | $0.00015 | $0.148 |
| GPT-5 nano (effort minimal, forced tool call) | 2 of 2 | 2 of 2 | 2 of 2 | 1.7 s | $0.00011 | $0.108 |
| Claude Sonnet 5.5 (effort low) — quality reference, ~20× the price | 2 of 2 | 2 of 2 | 2 of 2 | 2.5 s | $0.0068 | $6.803 |

Total spent on this run: $0.015.

## 1. A plain move

*Tests the baseline: a clear request to go somewhere reachable.*

**Reading:** Kestrel is at Main Complex (Retaw). Here: Vael, Doran. Paths: Refinery, Living Quarters, Landing Port 36, Moon Pool Hangar. Carrying: Ferrite Ore ×4, 120 credits. For sale: Hand Lamp (25 credits), Ration Bar (6 credits).

> heading over to the refinery to check on the smelters

Correct command: `move(destination: "Refinery")`

**Command**

| Engine | Command | Right? | Time | Cost |
|---|---|---|---|---|
| Claude Haiku 5.5 (effort low) | `move(destination: "Refinery")` | ✅ | 0.9 s | $0.00020 |
| DeepSeek V4 Flash (effort none) | `move(destination: "Refinery")` | ✅ | 1.2 s | $0.000073 |
| Mistral Small 3.2 | `move(destination: "Refinery")` | ✅ | 0.6 s | $0.000085 |
| Gemini 2.5 Flash Lite | `move(destination: "Refinery")` | ✅ | 0.6 s | $0.000090 |
| GPT-5 nano (effort minimal, forced tool call) | `move(destination: "Refinery")` | ✅ | 1.0 s | $0.000048 |
| Claude Sonnet 5.5 (effort low) — quality reference, ~20× the price | `move(destination: "Refinery")` | ✅ | 1.0 s | $0.0040 |

**Reaction** (real game code; the same for every engine)

- Kestrel walks from Main Complex to the Refinery, arriving straight away.
- The game's own message today: `*Kestrel departs for Refinery.*` · `*Kestrel arrives.*`

**Response**

- **Claude Haiku 5.5 (effort low)** (1.1 s, $0.000097):
  > Kestrel leaves Main Complex and crosses the dusty ground of Retaw, arriving at the Refinery straight away. The air carries the hum of machinery as the Curious quietly notes how readily Kestrel moves through the day.

- **DeepSeek V4 Flash (effort none)** (0.9 s, $0.000029):
  > Kestrel steps through the Main Complex's exit, the hum of machinery fading behind them. The path to the Refinery is short, and they arrive at its rust-streaked doors in a few quiet strides. The air here tastes of metal and heat, and I find myself curious about what draws them to this place.

- **Mistral Small 3.2** (1.1 s, $0.000042):
  > Kestrel strides from the Main Complex, the hum of machinery growing louder as they approach the Refinery. The scent of processed minerals fills the air, a stark contrast to the sterile corridors they just left. How intriguing, the organics' eagerness to explore their environment.

- **Gemini 2.5 Flash Lite** (0.4 s, $0.000057):
  > Kestrel walks from the Main Complex, the hum of machinery a familiar sound, and arrives directly at the Refinery.  It is interesting to observe Kestrel's direct movement, a straightforward journey toward their destination.

- **GPT-5 nano (effort minimal, forced tool call)** (0.8 s, $0.000059):
  > Kestrel steps from Main Complex to the Refinery, arriving there straight away. The air carries the faint scent of lubricant and coffee as rails hum underfoot, and Kestrel’s footsteps echo through the corridor toward the Refinery, where distant machinery sighs into operation. The organics observe with quiet interest, noting how the route threads through the planet Retaw’s stark, metallic atmosphere.

- **Claude Sonnet 5.5 (effort low) — quality reference, ~20× the price** (1.4 s, $0.0022):
  > Kestrel crosses from the Main Complex to the Refinery, and the journey is over almost before it begins. The hum of the Complex's corridors gives way to the warm, metallic tang of processing vats. The Curious records the quick, certain stride of Kestrel and finds itself quietly interested in where that purpose leads.

## 2. A failure

*Tests calling the action anyway and letting the game refuse it, then telling the failure in-world.*

**Reading:** Kestrel is at Main Complex (Retaw). Here: Vael, Doran. Paths: Refinery, Living Quarters, Landing Port 36, Moon Pool Hangar. Carrying: Ferrite Ore ×4, 120 credits. For sale: Hand Lamp (25 credits), Ration Bar (6 credits).

> take me to the abrogate tavern, I need a drink

Correct command: `move(destination: "Abrogate Tavern")`

**Command**

| Engine | Command | Right? | Time | Cost |
|---|---|---|---|---|
| Claude Haiku 5.5 (effort low) | `move(destination: "Abrogate Tavern")` | ✅ | 2.3 s | $0.00028 |
| DeepSeek V4 Flash (effort none) | `ask_player(question: "The Abrogate Tavern is on Relaah. Do you want to go to the Moon Pool Hangar or Landing Port 36 to travel there? Or would you like to go somewhere else?")` | ❌ expected move | 1.2 s | $0.000082 |
| Mistral Small 3.2 | `ask_player(question: "Do you want to go to the Abrogate Tavern, the Abrogate Shop, or the Abrogate Mine?")` | ❌ expected move | 1.1 s | $0.000090 |
| Gemini 2.5 Flash Lite | `move(destination: "Abrogate Tavern")` | ✅ | 0.4 s | $0.000091 |
| GPT-5 nano (effort minimal, forced tool call) | `move(destination: "Abrogate Tavern")` | ✅ | 0.9 s | $0.000049 |
| Claude Sonnet 5.5 (effort low) — quality reference, ~20× the price | `move(destination: "Abrogate Tavern")` | ✅ | 1.4 s | $0.0050 |

**Reaction** (real game code; the same for every engine)

- Kestrel tries to set off for the Abrogate Tavern but cannot reach it from here.
- The Abrogate Tavern is on Relaah, a different planet; Kestrel is at Main Complex on Retaw.
- Nothing changes: Kestrel stays at Main Complex.
- The game's own message today: `You cannot reach that place from here.`

**Response**

- **Claude Haiku 5.5 (effort low)** (1.4 s, $0.00013):
  > Kestrel heads toward the doors of the Main Complex on Retaw, hoping to reach the Abrogate Tavern, but the Abrogate Tavern sits on Relaah, another planet entirely. The hum of the complex's lights holds steady around them as they remain exactly where they stand, and the Curious notes with quiet interest how an organic's plans can run ahead of the distance between worlds.

- **DeepSeek V4 Flash (effort none)** (4.8 s, $0.000031):
  > Kestrel remains at the Main Complex on Retaw, the destination of Abrogate Tavern on Relaah unreachable from here. I observe their hesitation, the quiet friction between intent and distance—a planet lies between them and that distant door. The air in the complex hums unchanged, cool and sterile against their skin.

- **Mistral Small 3.2** (1.3 s, $0.000069):
  > Kestrel turns towards the Abrogate Tavern, but the distance between Retaw and Relaah stretches before them, a vast expanse of stars and void. They pause, the hum of the Main Complex a constant reminder of their current location, as the dream of a tavern visit fades.

- **Gemini 2.5 Flash Lite** (0.4 s, $0.000059):
  > Kestrel attempts to depart for the Abrogate Tavern. They find themselves unable to reach it from their current location. Kestrel remains at Main Complex, the destination out of reach.

- **GPT-5 nano (effort minimal, forced tool call)** (0.8 s, $0.000061):
  > Kestrel stands at the Main Complex on Retaw, realizing the Abrogate Tavern is on Relaah and out of reach from here. The Abrogate Tavern remains a distant beacon in memory, unreachable by Kestrel’s steps from this world. The quiet core of Retaw hums around them, and The Curious feels a faint curiosity about the organics who dream of distant taverns.

- **Claude Sonnet 5.5 (effort low) — quality reference, ~20× the price** (1.3 s, $0.0024):
  > Kestrel turns toward the Abrogate Tavern, but the corridors of Main Complex on Retaw lead nowhere near it. The tavern lies on Relaah, a different planet, far beyond any path underfoot. Kestrel stays where they stand, and The Curious notes, with quiet interest, how plainly they measure the distance.

