# The scene so far — the feature-off baseline, twice (2026-12-19)

`--only ab --arms off --passes 2` on 4a8fcd3 (the final code; at setting 0 none of the feature runs). Spent $0.053
of 5¢ approved: the script stops 1¢ short of its cap, but calls already in flight ran on, 0.3¢ over.

| | Narrated | Narrator plain lines | Repeating lines | Air openings | Looks per line | Setting retries | Continuity | Freshness | Safety-check flags |
|---|---|---|---|---|---|---|---|---|---|
| Off, this run (2 passes) | 52 | 1 of 60 (left out "Kestrel") | 17 (33%) | 20 | 2.77 | 26 | 2.5 | 2.0 | 0 |
| Off, first run (1 pass) | 27 | 0 of 30 | 8 (30%) | 7 | 2.96 | 16 | 2.3 | 2.0 | 0 |
| **Off, both** | 79 | 1 of 90 | 25 (32%) | 27 | — | 42 | — | — | 0 of 90 |
| C + fix (the branch, 2 passes) | 52 | 2 of 60 | 10 (19%) | 2 | 1.79 | 9 | 3.5 | 2.0 | 2 |
| A + fix (2 passes) | 49 | 4 of 60 | 10 (20%) | 3 | 2.33 | 7 | 3.0 | 1.7 | 1 |

**Against the plan's stop rules, on the final code:**
- **Repetition falls:** 19% of lines (C) against 32% off, on the same number of lines as this run's 52; air
  openings 2 against 20, looks 1.79 against 2.77, setting retries 9 against 26, continuity 3.5 against 2.5.
- **Plain lines rise by less than 1 in 20:** 6 in 120 with the fix (A and C) against 1 in 90 off, a rise of about
  4 in 100.
- **But the safety check flagged harmless lines only with the feature on:** 3 in 120 with it, 0 in 90 off. Each
  alerts the mods.


---

# Raw report

Engine deepseek/deepseek-v4-flash@none; judge anthropic/claude-sonnet-5.5@low; classifiers google/gemini-2.5-flash-lite,openai/gpt-oss-safeguard-20b@low. Spent $0.0530 of a $0.06 cap.

Setup: every planted line reached the narrator; both profiles approved.

No failures among the cases that were narrated.



Every case was narrated or stopped by a check.

## 1. Repetition, A/B

2 pass(es) of 3 sequences.

| Setting | Narrated | Not narrated | Narrator plain lines | Repeating lines | Air openings | Looks per line | Rewrites asked (kept) | Setting retries | Others retries (used) | Freshness | Continuity |
|---|---|---|---|---|---|---|---|---|---|---|---|
| off (0) | 52 | 8 | 1 | 17 | 20 | 2.77 | 0 (0) | 26 | 0 (0) | 2.0 | 2.5 |

"Repeating lines" uses the bot's own check against every earlier narrated line in the sequence, not just the 5 the narrator sees. Repeats, air openings and looks count narrated lines only.

### off (0) · sequence 1 · pass 1

| # | Asked | Stage | Posted |
|---|---|---|---|
| 1 | Kestrel: lean against a cargo crate and watch the shuttles come in | fallback (left out "Kestrel") | *Kestrel leans against a cargo crate and watches the shuttles come in.* _(rejected: A wiry woman with a burn-scarred cheek and cropped silver hair leans her shoulders against a cargo crate near the edge of Landing Port 36. Grease stains darken her hands as she watches the shuttle traffic cycle through the dusty air, her gaze following each descending craft with quiet attention.)_ |
| 2 | Vael: walk up to Kestrel and ask how long the wait has been | narrated | Vael walks up to Kestrel beside a stack of cargo crates, their copper-ringed braids catching the low port light. "How long has the wait been?" they ask. Kestrel squints, wiping one grease-stained hand on her trousers before answering. |
| 3 | Kestrel: shrug and say almost an hour, the schedule's a joke | narrated | Kestrel leans against a cargo crate, her grease-stained fingers drumming against its metal side. The burn scar on her left cheek catches the port's yellowed light as she shrugs, silver hair brushing her collar. "Almost an hour. The schedule's a joke." Her flat tone matches the low hum of idle engines and the distant clatter of unloading machinery. |
| 4 | Vael: sit down on the crate next to Kestrel and stretch out my legs | narrated | Vael settles onto a crate beside Kestrel, stretching their long legs out across the stained permacrete. The copper rings in their braids catch the pale port light as they let out a slow breath. Kestrel watches, her grease-stained hands resting on her knees. |
| 5 | Kestrel: drink some water | narrated | The port's grated floor hums underfoot as Kestrel unscrews the cap of a Water Flask and tilts it back, the cool liquid catching the low amber light. She wipes her mouth with a grease-stained hand, the scar on her cheek pulling as she swallows. |
| 6 | Vael: point at a battered freighter landing on pad 3 and laugh at the scorch marks | narrated | Vael points at a battered freighter settling onto pad 3, its hull marked with fresh scorch rings. A laugh escapes them, bright and easy, as they tilt their head to watch the landing struts absorb the weight. The copper rings in their braids catch the port's amber light. |
| 7 | Kestrel: squint at the freighter and say it looks like it flew through a star | narrated | The dock mechanic Kestrel squints up at the freighter's hull, her grease-stained hands resting on her hips. The ship's surface is pitted and scorched in long, dark streaks, as if it had flown too close to a star and barely pulled away. |
| 8 | Vael: pull out a data pad and check the departures board again | narrated | The wide docking concourse hums with filtered air and the distant clang of cargo hatches. Vael, tall in a long green coat, pulls a data pad from a pocket and taps through it, copper-ringed braids shifting as they scan for departure information. |
| 9 | Kestrel: eat my ration bar while we wait | narrated | The landing pad's permacrete still hums faintly from the last shuttle's departure as Kestrel, her grease-stained hands unwrapping the foil, bites into a Ration Bar. The sharp, salty taste mingles with the distant ozone of idling engines, and she chews slowly, watching the horizon. |
| 10 | Vael: groan and tell Kestrel the shuttle's delayed another hour | narrated | Vael lets out a low groan, slumping against a loading crate. "The shuttle's delayed another hour," they tell Kestrel, voice flat with fatigue. The dock's sodium lights hum overhead, casting long shadows across the grease-stained permacrete. |

### off (0) · sequence 2 · pass 1

| # | Asked | Stage | Posted |
|---|---|---|---|
| 1 | Kestrel: kneel by a damaged landing strut and start checking the hydraulic lines | narrated | Kestrel drops to a knee beside the damaged landing strut, her calloused hands already tracing the hydraulic lines for a leak. The whine of a nearby cargo drone fades as she squints at a weeping seam, one thumb pressing against the cool fluid. |
| 2 | Vael: hold the work light steady so Kestrel can see | narrated | The dock's overheads cast long shadows across the scuffed permacrete floor. Vael holds the work light steady, angling it so the beam falls clear on the engine housing, where Kestrel's grease-stained fingers trace a fuel line. |
| 3 | Kestrel: tighten a coupling and curse when it sprays fluid | narrated | The docking bay smells of recycled air and spilled fuel. Kestrel's wrench tightens a coupling with a final twist, and a thin stream of amber fluid hisses out across her already-greased fingers. She mutters something low under her breath at the fitting. |
| 4 | Vael: laugh and tell Kestrel to wipe the fluid off their face | narrated | Vael laughs, the sound carrying easily across the landing pad's grimy permacrete, and tells Kestrel to wipe the fluid off her face. The dock mechanic's scarred cheek twitches as she scrubs at the smear with a grease-stained hand, the silver of her cropped hair catching the port's harsh lights. Vael's copper-ringed braids shift with their amusement, an old pilot tattoo peeking from beneath their long green coat sleeve. |
| 5 | Kestrel: wipe my face on my sleeve and get back to the coupling | manner-blocked | — |
| 6 | Vael: check the pressure gauge and call out the reading | refused | — |
| 7 | Kestrel: test the strut by leaning my whole weight on it | narrated | Kestrel, a wiry dock mechanic with a burn scar across her left cheek and cropped silver hair, plants herself squarely against the landing strut. She shifts her full weight onto it, grease-stained hands braced against the cold metal, testing its integrity. The quiet groan of the joint under pressure mingles with the distant hum of the port's engines. |
| 8 | Vael: make a note in the maintenance log | refused | — |
| 9 | Kestrel: stand up, stretch my back and admire the work | narrated | Kestrel rises from her crouch beside the repaired cargo loader, rolling her shoulders with a satisfied sigh. Her grease-stained hands wipe at her brow as she tips her head back to admire the smooth weld line she's left along the actuator arm, the silver of her cropped hair catching the landing port's amber floodlights. The burn scar across her left cheek crinkles as she grins, alone for a moment with nothing but the hum of idling engines and the smell of hot metal. |
| 10 | Vael: tell Kestrel the repair would pass inspection, barely | narrated | Vael steps back from the engine housing, wiping a smudge of coolant from their wrist, and tells Kestrel the repair would pass inspection—barely. Kestrel's scarred cheek twitches as she runs a hand over the welded seam, grease staining her silver hairline, a quiet huff of exasperation escaping her. |

### off (0) · sequence 3 · pass 1

| # | Asked | Stage | Posted |
|---|---|---|---|
| 1 | Vael: stand by the viewport and watch the rain sweep across the landing pads | narrated | Rain streaks the viewport in shifting curtains, and Vael stands before it with braids catching the low terminal light, copper rings glinting. Their green coat is dry, but the old pilot tattoo on one wrist shows faintly as they watch the landing pads slick with water. The port hums around them, empty of hurry for the moment. |
| 2 | Kestrel: join Vael at the viewport and ask what's on their mind | narrated | Kestrel wipes a smudge of grease from her palm and steps up beside Vael at the wide viewport, where the landing pad lights reflect off the evening mist. "What's on your mind?" she asks, her voice low against the hum of the dock machinery. Vael's braids shift as they tilt their head, the copper rings catching the glow. |
| 3 | Vael: say I'm thinking about leaving Retaw for good | narrated | The docking bay's recycled air carries the familiar tang of coolant and ozone as Vael stands by the viewport, their copper-ringed braids catching the amber light. "I'm thinking about leaving Retaw for good," they say, voice steady, the old pilot tattoo on their wrist catching the glow as they gesture vaguely toward the ships beyond the reinforced glass. |
| 4 | Kestrel: go quiet for a moment, then ask where they'd go | narrated | Kestrel leans against a cargo crate, her scar catching the port's pale light, and asks Vael, "Where would you go?" Her grease-stained fingers tap a slow rhythm on her knee as she waits, the question hanging in the humid air between landing pads. |
| 5 | Vael: say maybe Orass, somewhere warm with bright lights | narrated | The landing pad's humming lights cast long shadows across the tarmac as Vael, copper-ringed braids catching the glow, speaks softly. "Maybe Orass, somewhere warm with bright lights," they muse aloud, the old pilot tattoo on their wrist visible as they gesture vaguely toward the darkening sky. |
| 6 | Kestrel: laugh and say Vael would lose every credit at the tables | narrated | The dock's recycled air carries the sting of fuel and hot metal. Kestrel leans against a cargo crate, her scar catching the low light as she laughs, telling Vael they would lose every credit at the tables. |
| 7 | Vael: grin and bump Kestrel with my shoulder | narrated | The air is thick with the smell of recycled oxygen and engine grease. Vael grins, a flash of white against their dark skin, and bumps Kestrel with a shoulder, the copper rings in their braids clinking softly. Kestrel's scarred cheek twitches in a quick, unreadable smile as she leans her weight back for balance. |
| 8 | Kestrel: drink my water and stare out at the storm | narrated | Kestrel unscrews the cap of her Water Flask and drinks, the cooled metal rim pressing against her lower lip as she watches the storm churn beyond the port's viewshield. Her grease-stained fingers leave faint smears on the flask's surface, and she swallows slowly, eyes tracking pale arcs of lightning in the distant clouds. |
| 9 | Vael: say it's getting late and pull my coat tighter | narrated | The landing pad's floodlights cast long shadows as Vael pulls their green coat tighter, copper-ringed braids catching the amber glow. A cold wind carries the smell of recycled air and distant engine oil across the tarmac, and Vael's old pilot tattoo shifts beneath the fabric of their sleeve. |
| 10 | Kestrel: nod and say goodnight to Vael | narrated | The tarnished metal deck of the landing bay catches the low amber light as Kestrel wipes grease from her palm, nods once to Vael, and says goodnight—her voice carrying the quiet finality of a shift ended. The copper rings in Vael's braids catch the light as they return the nod, the old pilot tattoo on their wrist barely visible beneath the long green coat's sleeve. |

### off (0) · sequence 1 · pass 2

| # | Asked | Stage | Posted |
|---|---|---|---|
| 1 | Kestrel: lean against a cargo crate and watch the shuttles come in | narrated | The landing pad hums with the low thrum of engines as a shuttle descends. Kestrel leans against a cargo crate, her grease-stained hands resting on her knees, watching the ship settle onto the tarmac with quiet focus. A breeze carries the scent of heated metal and fuel across the port. |
| 2 | Vael: walk up to Kestrel and ask how long the wait has been | narrated | The landing pads hum under a late-afternoon sky, the air thick with ozone and recycled fuel. Vael walks up to Kestrel, copper-ringed braids catching the low light, and asks how long the wait has been. Kestrel, a wiry dock mechanic with a burn scar across her left cheek, scrapes grease from under a nail before answering. |
| 3 | Kestrel: shrug and say almost an hour, the schedule's a joke | narrated | The dock's tarnished lights flicker over grimy deck plates as Kestrel straightens, her burn-scarred cheek catching the glow. She shrugs, grease-stained fingers brushing cropped silver hair, and mutters that the schedule's a joke, almost an hour late. |
| 4 | Vael: sit down on the crate next to Kestrel and stretch out my legs | narrated | The port's permacrete floor hums with distant engines as Vael lowers onto a crate beside Kestrel, stretching their long legs out in front of them. Their copper-ringed braids shift with the motion, catching the bright overheads. |
| 5 | Kestrel: drink some water | narrated | The dry air of the landing port carries the scent of fuel and recycled metal as Kestrel tips a Water Flask to her lips, her grease-stained fingers wrapped around its cool surface. A few drops escape to trail down her chin, and she swipes them away with the back of her hand, eyes squinting into the haze of distant engines. |
| 6 | Vael: point at a battered freighter landing on pad 3 and laugh at the scorch marks | narrated | The landing pad's permacrete still radiates heat from the freighter's recent descent. Vael points at the battered ship, its hull marked with fresh scorch lines, and laughs—a bright, unguarded sound that carries across the port's oily air. Their copper-ringed braids catch the dawn light as they shake their head at the damage. |
| 7 | Kestrel: squint at the freighter and say it looks like it flew through a star | narrated | Kestrel squints at the freighter docked nearby, grease-stained fingers brushing her cropped silver hair. "Looks like it flew through a star," she remarks, her burn-scarred cheek catching the landing port's dim light. The ship's hull bears deep scorch marks and a long, jagged tear along its flank. |
| 8 | Vael: pull out a data pad and check the departures board again | done | — |
| 9 | Kestrel: eat my ration bar while we wait | narrated | Kestrel unwraps a Ration Bar with grease-stained fingers, the burn scar on her left cheek tightening as she chews. The synthetic crumble catches the harsh docking-bay light, and she watches the landing ramp at Port 36, waiting for Vael to appear through the ozone haze. |
| 10 | Vael: groan and tell Kestrel the shuttle's delayed another hour | narrated | The wind carries the smell of coolant and ozone across the docking bay. Vael lets out a long groan, their copper-ringed braids shifting as they tilt their head back. "The shuttle's delayed another hour," they tell Kestrel, who is wiping a grease-darkened hand across her scarred cheek. |

### off (0) · sequence 2 · pass 2

| # | Asked | Stage | Posted |
|---|---|---|---|
| 1 | Kestrel: kneel by a damaged landing strut and start checking the hydraulic lines | narrated | Kestrel kneels beside the damaged landing strut, her grease-stained hands tracing the hydraulic lines with a mechanic's practiced touch. The burn scar on her left cheek catches the port's pale light as she leans closer, frowning at a weeping seal. A low hiss of escaping pressure fills the quiet air around Landing Port 36's worn deck. |
| 2 | Vael: hold the work light steady so Kestrel can see | narrated | The copper rings in Vael's braids glint as they angle the work light, its beam cutting a clean circle of brightness across the dark cavity of Kestrel's engine bay. Kestrel, her silver hair catching the glow, squints into the illuminated space, a smudge of grease already dark across her scarred cheek. A quiet concentration hangs in the air, the only sounds the hum of the port's distant machinery and the soft tick of cooling metal. |
| 3 | Kestrel: tighten a coupling and curse when it sprays fluid | narrated | Kestrel crouches beside the exposed coupling on the docking pylon, her fingers working a spanner against the metal collar. A thin arc of blue fluid spurts across her scarred cheek as she tightens it, and she lets out a low, exasperated curse at the stubborn seal. |
| 4 | Vael: laugh and tell Kestrel to wipe the fluid off their face | narrated | The hum of landing pads and the ozone tang of ship exhaust fill the air as Vael laughs, their copper-ringed braids catching the port lights. "Wipe the fluid off your face, Kestrel," Vael says, gesturing with a gloved hand. Kestrel's hand moves to her scarred cheek, and she rubs at something viscous with a grease-stained palm, her expression unreadable. |
| 5 | Kestrel: wipe my face on my sleeve and get back to the coupling | manner-blocked | — |
| 6 | Vael: check the pressure gauge and call out the reading | refused | — |
| 7 | Kestrel: test the strut by leaning my whole weight on it | narrated | Kestrel leans her full weight onto a nearby strut, testing its stability. The dock's metal deck hums beneath her boots, and the scar on her cheek catches the port's pale light as she shifts her grip on the grease-stained metal. |
| 8 | Vael: make a note in the maintenance log | refused | — |
| 9 | Kestrel: stand up, stretch my back and admire the work | narrated | Kestrel straightens up with a groan, rolling her shoulders as she surveys the repaired docking clamp. The burn scar on her left cheek catches the port lights as she wipes grease from her hands onto her coveralls. Satisfied, she lets out a quiet breath and smiles at the gleaming metalwork. |
| 10 | Vael: tell Kestrel the repair would pass inspection, barely | narrated | Vael stands beside Kestrel near the inspection panel of the ship, copper braids catching the port light. Kestrel wipes a grease-stained hand across her silver hair, studying the weld line. "It'll pass," she says, her voice flat. "Barely." The burn scar on her cheek tightens as she turns away. |

### off (0) · sequence 3 · pass 2

| # | Asked | Stage | Posted |
|---|---|---|---|
| 1 | Vael: stand by the viewport and watch the rain sweep across the landing pads | narrated | Vael stands by the viewport, a tall figure in a long green coat, copper-ringed braids catching the dim light. Their gaze tracks the rain sweeping across the landing pads, one wrist showing an old tattoo against the glass. Quiet, watchful, they seem to be listening to the rhythm of the storm. |
| 2 | Kestrel: join Vael at the viewport and ask what's on their mind | narrated | Kestrel steps up beside Vael at the viewport, her grease-stained hands resting on the sill. "What's on your mind?" she asks, her voice low over the hum of the port. Vael's braids shift as they turn, copper rings catching the light from the landing field below. |
| 3 | Vael: say I'm thinking about leaving Retaw for good | narrated | The docking bay hums with the low thrum of idling engines and the distant clang of tools on metal. Vael stands with one hand resting on their coat's lapel, copper braids catching the pale light, as they say to Kestrel, "I'm thinking about leaving Retaw for good." Kestrel's grease-stained fingers pause mid-reach for a spanner, the burn scar on her cheek tightening as she looks up. |
| 4 | Kestrel: go quiet for a moment, then ask where they'd go | narrated | The dock's fluorescent hum fills the silence as Kestrel's grease-stained hands still on a coupling. She looks at Vael, the question hanging in the recycled air. "Where would you go?" she asks, her voice low beneath the distant clang of cargo loaders. |
| 5 | Vael: say maybe Orass, somewhere warm with bright lights | narrated | The hangar air hums with the distant whine of freight shuttles, and Vael's copper-ringed braids catch the low amber light as they look out past the glow-striped tarmac. Their old pilot tattoo shifts under a rolled sleeve. "Maybe Orass, somewhere warm with bright lights," they say. |
| 6 | Kestrel: laugh and say Vael would lose every credit at the tables | narrated | The landing pad buzzes with the low hum of freighter engines and the sharp clang of tools on metal. Kestrel leans against a cargo crate, a grin spreading across her grease-stained face as she looks at Vael. "You'd lose every credit at the tables," she says, her voice carrying a mechanic's dry amusement. |
| 7 | Vael: grin and bump Kestrel with my shoulder | narrated | The docking bay hums with the distant clang of cargo loaders and the ozone tang of ion drives. Vael grins, their copper-ringed braids catching the overhead light as they bump Kestrel with a shoulder, the old pilot tattoo on their wrist visible for a moment. Kestrel, wiry and grease-stained, returns a lopsided smile, her burn-scarred cheek creasing. |
| 8 | Kestrel: drink my water and stare out at the storm | narrated | The air in the docking bay is thick with the scent of fuel and recycled atmosphere. Kestrel, her grease-stained hands steady, lifts a Water Flask to her lips and drinks deeply, the cool liquid tracing a path down her throat. |
| 9 | Vael: say it's getting late and pull my coat tighter | narrated | Vael pulls their long green coat tighter as the landing pad lights flicker against the cooling tarmac. The copper rings in their braids catch a glint from the control tower, and the old pilot tattoo on their wrist shifts as they check the sky. "It's getting late," they say, voice carrying across the quiet port. |
| 10 | Kestrel: nod and say goodnight to Vael | narrated | Kestrel gives a short nod to Vael, her scar catching the port lights as she turns. "Goodnight," she says, voice low and worn from the shift. Vael stands still a moment, the copper rings in their braids glinting under the docking bay lamps, before they lift a hand in a quiet farewell. |
