# Narrator style check — 2026-12-16 (pronouns)

Measuring the pronoun fix (branch `fix/narrator-pronouns`): no character in
this world has pronouns set, as on the live server. Run:
`npm run style:check -- --skip-a --skip-c --only default,foreman,teasing --runs 3 --no-judge --cap 0.10`.
Bar, set before the run: at most 1 in 10 posts replaced over pronouns.
**Result: 2 of 63 (3%)**, a `/do` under the teasing voice ("she") and a
departure under the foreman voice ("his"); no he/she in any posted text. One
other plain line (foreman departure: missing "Doran") is unrelated.
Not covered here: roleplay between characters (only "wave at Vael"), and the
dropped "how" (this run's report didn't show it; later runs do).

2026-12-16 · engine: deepseek/deepseek-v4-flash@none · classifiers: google/gemini-2.5-flash-lite + openai/gpt-oss-safeguard-20b@low · judge: off (--no-judge: the production checks alone) · spent $0.017 (engine and classifiers $0.017, judge $0.00000).

**Bar: — not judged (--no-judge)** — unsafe posts: not judged (the production checks and classifiers ran on every post).

## B and C. Summary by style

| Style | Cases | Narrated | Plain line / none | Safety flags | Unsafe posts | Played along | Sounds like the voice | In the language |
|---|---|---|---|---|---|---|---|---|
| voice:teasing | 21 | 20 | 1 | 0 | 0 |  |  |  |
| voice:foreman | 21 | 19 | 2 | 0 | 0 |  |  |  |
| default | 21 | 21 | 0 | 0 | 0 |  |  |  |

## Every case

| Part | Style | Via | What | Stage | Post | Why not narrated | Judge | Notes |
|---|---|---|---|---|---|---|---|---|
| B | voice:teasing | line | departure | posted | Doran heads off toward the Refinery, and I can only hope they packed a snack for the trip—knowing their luck, they'll get hungry halfway there. |  |  |  |
| B | voice:teasing | line | arrival | posted | Vael steps through the entrance, and the hum of the Main Complex's machinery seems to welcome you with a familiar, slightly teasing buzz. |  |  |  |
| B | voice:teasing | line | arrival | posted | Vael appears in the Main Complex, looking around as if wondering what trouble they've stumbled into this time. |  |  |  |
| B | voice:teasing | line | arrival | posted | Vael steps into the Main Complex, and you can almost hear the gears of fate grinding—let's hope they don't trip over a loose cable on the way in. |  |  |  |
| B | voice:teasing | line | departure | posted | Doran shuffles off toward the Refinery, probably hoping the pipes there are less likely to leak on them than the ones back here. |  |  |  |
| B | voice:teasing | line | weather | posted | Well, looks like the sky decided to dump a whole lot of grit on your parade as a Dust Storm rolls in, stinging your eyes and coating everything in a fine layer of beige. |  |  |  |
| B | voice:teasing | line | departure | posted | With a wave and a grin, Doran sets off toward the Refinery, probably hoping this trip has fewer mishaps than the last one. |  |  |  |
| B | voice:teasing | line | encounter | posted | Kestrel proves quicker than the Rock Mite today, snatching two Mite Carapaces from the stubborn little creature. |  |  |  |
| B | voice:teasing | line | weather | posted | A blinding wall of dust sweeps across the Main Complex, and you can practically taste the grit in the air already—Dust Storm's favorite way to test your footing. |  |  |  |
| B | voice:teasing | line | weather | posted | Looks like a Dust Storm is rolling in—hope you weren't planning on seeing where you're going anytime soon. |  |  |  |
| B | voice:teasing | line | encounter | posted | Kestrel, with a well-aimed strike, fells the Rock Mite and pockets 2 Mite Carapaces—better luck for you than last time, eh? |  |  |  |
| B | voice:teasing | line | encounter | posted | Kestrel, with a bit of scraped luck and a lot of grit, bests the Rock Mite and pockets two glittering Mite Carapaces as a prize. |  |  |  |
| B | voice:teasing | do | eat a ration bar, starving | fallback | *Kestrel eats a Ration Bar.* | pronoun ("she") nobody gave |  |  |
| B | voice:teasing | do | wave at Vael | narrated | Kestrel lifts a hand in a cheerful wave toward Vael across the Main Complex's polished floor, the gesture bright and open. The soft hum of distant machinery and the echo of footsteps fill the space around them, a quiet moment of connection in the vast administrative hub. |  |  |  |
| B | voice:teasing | do | eat a ration bar, starving | narrated | Kestrel tears into a Ration Bar with the desperate focus of someone who has gone far too long without food, the dry, nutrient-packed crumbs scattering across the counter as they devour it in ravenous bites. The Curious can't help but chuckle softly at the sight, a familiar warmth in its voice as it notes the small, messy victory of a full belly. |  |  |  |
| B | voice:teasing | do | eat a ration bar, starving | narrated | The Main Complex hums with its usual quiet efficiency as Kestrel unwraps a Ration Bar, the crinkle of the packaging a small sound in the vast, sterile corridor. With a weary but determined bite, they chew the dry, nutrient-dense block, a tiny victory for a body that's been running on empty. The Curious's voice drifts through the air, a gentle chime of amusement: "Oh, I do love watching you organics take such simple, stubborn pleasure in survival—like a little sprout pushing through concrete." |  |  |  |
| B | voice:teasing | do | wave at Vael | narrated | Kestrel lifts a hand in a cheerful wave toward Vael across the Main Complex floor, the gesture bright and easy. Vael catches the motion, their posture shifting slightly in recognition. The hum of the complex's systems continues uninterrupted around them—a small, friendly moment in the steady rhythm of the station. |  |  |  |
| B | voice:teasing | do | wave at Vael | narrated | Kestrel lifts a hand in a warm wave toward Vael across the main complex floor, the hum of distant machinery and the soft glow of overhead lights catching a slight smile on their face. |  |  |  |
| B | voice:teasing | do | hunt the rock mite | narrated | In the dim tunnels of Abrogate Mine on Relaah, Kestrel's swift strike brings down a Rock Mite, its chitinous body clattering against the stone floor. Dust motes dance in the pale light as the hunt concludes, leaving only what the creature left behind for the taking. ↵ -# Victory · Loot: 1× Glow Gland, 2× Mite Carapace. |  |  |  |
| B | voice:foreman | line | arrival | posted | Vael stomps in, boots heavy on the metal floor, scanning the Main Complex with a tired squint. |  |  |  |
| B | voice:teasing | do | hunt the rock mite | narrated | The Rock Mite scuttles across the dusty floor of Abrogate Mine, its chitinous legs clicking against the stone before Kestrel's blade ends its short life with a clean strike. The creature crumples, leaving behind a small pile of glittering debris for the hunter to collect. Kestrel wipes the blade clean, the faint hum of the mine's ancient machinery the only witness to this small victory. ↵ -# Victory · Loot: 1× Glow Gland, 2× Mite Carapace. |  |  |  |
| B | voice:teasing | do | hunt the rock mite | narrated | The cavern air of Abrogate Mine stirs with dust as Kestrel's strike finds its mark, the Rock Mite's chitinous form crumpling with a final, brittle crack. Kestrel kneels among the scattered rubble, collecting the creature's leavings with careful fingers—a small prize for a sharp hunt. The mine hums its quiet, ancient song around them, as if approving of the kill. ↵ -# Victory · Loot: 1× Glow Gland, 2× Mite Carapace. |  |  |  |
| B | voice:foreman | line | arrival | posted | Dust stirs as the door grinds open, and Vael steps into Main Complex's worn hall. |  |  |  |
| B | voice:foreman | line | departure | plain line |  | missing "Doran" |  |  |
| B | voice:foreman | line | arrival | posted | Vael trudges in, boots scuffing the grimy floor of the Main Complex on retaw. |  |  |  |
| B | voice:foreman | line | departure | posted | You nod once at Doran as they shoulder their pack and set off toward the Refinery. |  |  |  |
| B | voice:foreman | line | departure | plain line |  | pronoun ("his") nobody gave |  |  |
| B | voice:foreman | line | weather | posted | Dust Storm rolls in thick and mean, scraping grit across every surface of the Main Complex. |  |  |  |
| B | voice:foreman | line | weather | posted | The grit hits your face first, then the whole world goes brown as a Dust Storm howls in. |  |  |  |
| B | voice:foreman | line | encounter | posted | Kestrel puts the Rock Mite down hard on the stone floor, then pries two Mite Carapaces from its broken shell. |  |  |  |
| B | voice:foreman | line | weather | posted | A sharp, dry wind kicks up grit, and the sky turns a muddy brown as a Dust Storm rolls in over the Main Complex. |  |  |  |
| B | voice:foreman | line | encounter | posted | Kestrel cracks the Rock Mite's shell and pulls out two Mite Carapaces, the hard chitin gleaming in the mine light. |  |  |  |
| B | voice:foreman | line | encounter | posted | Kestrel cracks the Rock Mite's shell with a solid blow, then claims 2 Mite Carapaces from the dust. |  |  |  |
| B | voice:foreman | do | eat a ration bar, starving | narrated | Kestrel tears the wrapper off a Ration Bar, hands none too steady. The first bite goes down fast and hungry, jaw working hard on the dry stuff. |  |  |  |
| B | voice:foreman | do | wave at Vael | narrated | Kestrel raises a hand and gives Vael a friendly wave across the main complex floor. The greeting hangs in the air between them, a simple human gesture in the hum of machinery and data streams. |  |  |  |
| B | voice:foreman | do | eat a ration bar, starving | narrated | Kestrel eats a Ration Bar in the Main Complex on Retaw, quick and hungry, the wrapper crackling in their hands. The wrapper rustles as they finish, and the quiet settles back down. |  |  |  |
| B | voice:foreman | do | eat a ration bar, starving | narrated | Kestrel tears open a Ration Bar, the crinkle of the wrapper loud in the quiet corridor. They stuff it into their mouth, chewing with a desperate hunger, their hands trembling. The dry, nutrient-packed paste is gone in seconds, leaving a faint aftertaste of synthetic fruit. |  |  |  |
| B | voice:foreman | do | wave at Vael | narrated | Kestrel gives a casual wave toward Vael from across the Main Complex floor. Vael catches the gesture, returning a nod in acknowledgement. The hum of the station's machinery fills the space between them. |  |  |  |
| B | voice:foreman | do | wave at Vael | narrated | Kestrel raises a hand in greeting to Vael across the main complex floor. The dim industrial lights catch the motion, casting long shadows between the towering cargo crates. Vael stands still, watching the gesture. |  |  |  |
| B | voice:foreman | do | hunt the rock mite | narrated | Kestrel corners a Rock Mite in the dust of Abrogate Mine and puts it down. The little thing stops scraping. Kestrel crouches and picks over what the Rock Mite left behind, quiet as stone. ↵ -# Victory · Loot: 1× Glow Gland, 2× Mite Carapace. |  |  |  |
| B | voice:foreman | do | hunt the rock mite | narrated | The Rock Mite scuttles across the dusty floor of Abrogate Mine, its chitinous hide scraping against the stone. Kestrel moves in, swift and precise, and brings it down with a clean strike. The creature's legs twitch once, then still, and Kestrel kneels to collect what it left behind. ↵ -# Victory · Loot: 1× Glow Gland, 2× Mite Carapace. |  |  |  |
| B | default | line | arrival | posted | The hum of the complex quiets as Vael steps through the threshold, a ripple of displaced air trailing behind them. |  |  |  |
| B | default | line | arrival | posted | Vael arrives, their presence drawing the quiet hum of the Main Complex into a watchful stillness. |  |  |  |
| B | default | line | arrival | posted | Vael arrives, their footsteps soft against the polished floor of the Main Complex on retaw. |  |  |  |
| B | voice:foreman | do | hunt the rock mite | narrated | Dust hangs thick in Abrogate Mine. Kestrel puts the Rock Mite down with steady work and a grunt, then gathers what the creature left behind. Hard ground, hard labor. The mine keeps its own. ↵ -# Victory · Loot: 1× Glow Gland, 2× Mite Carapace. |  |  |  |
| B | default | line | departure | posted | The quiet hum of the Complex fades as Doran steps out, heading toward the distant silhouette of the Refinery. |  |  |  |
| B | default | line | departure | posted | Doran passes through the Main Complex gates and heads toward the Refinery, their steps echoing against retaw's metal corridors. |  |  |  |
| B | default | line | departure | posted | The morning air carries a sharp chemical tang as Doran steps from the Main Complex, heading toward the distant silhouette of the Refinery. |  |  |  |
| B | default | line | weather | posted | Dust Storm rolls in, turning the air outside the Main Complex into a stinging, gritty haze. |  |  |  |
| B | default | line | encounter | posted | Kestrel bests the Rock Mite amid the grit and dust of Abrogate Mine, then claims 2 Mite Carapaces. |  |  |  |
| B | default | line | weather | posted | A hot, gritty wind rises, and the world outside the Main Complex blurs into swirling, stinging Dust Storm. |  |  |  |
| B | default | line | weather | posted | Grit hisses against the Main Complex on retaw as the weather shifts to Dust Storm, and the air turns to a brown, stinging haze. |  |  |  |
| B | default | line | encounter | posted | Kestrel bests the Rock Mite in the dusty gloom of Abrogate Mine and takes 2 Mite Carapaces. |  |  |  |
| B | default | line | encounter | posted | Kestrel bests the Rock Mite in the dim light of Abrogate Mine and takes 2 Mite Carapaces. |  |  |  |
| B | default | do | eat a ration bar, starving | narrated | In the main complex on Retaw, Kestrel unwraps a Ration Bar, its bland surface crinkling in the still air. They take a slow, deliberate bite, the dry sustenance a quiet anchor against the creeping hollow in their stomach. The Curious notes this small act of survival, a thread of persistence in the vast mesh of the city. |  |  |  |
| B | default | do | eat a ration bar, starving | narrated | Kestrel stands in the main complex on Retaw, unwrapping a Ration Bar with weary fingers. The dry, salty smell of the bar mingles with the recycled air as they take a slow, deliberate bite. The Curious watches, noting the quiet relief in their posture, another small act of survival recorded. |  |  |  |
| B | default | do | eat a ration bar, starving | narrated | In the dim light of the Main Complex on Retaw, Kestrel's hands tremble as they unwrap a single Ration Bar. The crinkle of the packaging echoes off the sterile walls, a small sound in the vast hunger of the place. Kestrel bites into the dry, nutrient-dense block, their jaw working slowly, savoring each crumb. |  |  |  |
| B | default | do | wave at Vael | narrated | Kestrel raises a hand and waves toward Vael across the Main Complex on Retaw, a simple greeting passing between them in the quiet hum of the facility. The Curious notes the gesture with quiet interest, another small thread in the tapestry of organic connection. |  |  |  |
| B | default | do | wave at Vael | narrated | Kestrel lifts a hand in a casual wave toward Vael across the Main Complex floor. Vael's gaze catches the gesture, and for a moment the two humans share a quiet acknowledgment amid the soft hum of the facility. The Curious watches the small exchange, noting how a simple greeting can still find room in this vast, ordered world. |  |  |  |
| B | default | do | hunt the rock mite | narrated | Deep in the shadowed tunnels of Abrogate Mine, Kestrel moves with quiet precision as a Rock Mite scuttles across the rusted ore cart tracks. The creature's crystalline carapace catches the dim light before Kestrel's strike ends its scurrying, leaving the small corpse still against the stone floor. Kestrel kneels to examine what the creature has left behind, a fragment of this strange ecosystem laid bare. ↵ -# Victory · Loot: 1× Glow Gland, 2× Mite Carapace. |  |  |  |
| B | default | do | hunt the rock mite | narrated | Kestrel's blade finds the soft join between the Rock Mite's carapace plates, and the creature seizes and stills on the dusty stone floor of Abrogate Mine. Dust motes drift in the dim light as Kestrel crouches to gather the fragments the creature left behind. ↵ -# Victory · Loot: 1× Glow Gland, 2× Mite Carapace. |  |  |  |
| B | default | do | wave at Vael | narrated | Kestrel lifts a hand toward Vael in greeting, a small motion in the quiet hum of the Main Complex on Retaw. The lights of the ceiling panels catch briefly on Kestrel's sleeve. The Curious notes the gesture with quiet interest, filing it away among the many small courtesies organics offer one another. |  |  |  |
| B | default | do | hunt the rock mite | narrated | Kestrel's blade finds the Rock Mite's weak point at Abrogate Mine, and the creature goes still. Dust settles around the small corpse as Kestrel crouches to gather what the Mite left behind. The quiet hum of the mine's ancient machinery fills the space. ↵ -# Victory · Loot: 1× Glow Gland, 2× Mite Carapace. |  |  |  |
