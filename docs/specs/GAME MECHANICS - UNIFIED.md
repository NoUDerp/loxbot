# loxbot — Game Mechanics (Unified)

The complete, player-facing rules of the loxbot world, consolidated from every
phase spec and **verified against the live code**. Numbers here are the actual
defaults in the implementation; GMs can retune most of them (see
[Ch. 20](#20-quick-reference)). Where the original specs and the code diverged,
the code wins and the difference is called out in a **▸ Spec/code note**.

---

## 1. Vision & design philosophy

loxbot runs a Discord server as a **living science-fiction world**. Players
inhabit characters (aliens, engineered beings, humans) and explore planets and
places. The world is **hidden unless you are present** — you only see the
location you currently occupy.

- **Journey vs. prize.** The journey (growth, knowledge, story) and the prize
  (rare, historied, powerful items) reinforce each other. The move that makes
  both real: **items that are transferable, sellable, and stealable** — turning a
  predictable journey into a contested one.
- **Repeatable content** that generates journeys: **monster slaying** and
  **ruins pillaging**, each dangerous and rewarding.
- **Native Discord** is the interface: channels are locations, roles/permissions
  are visibility and status, reactions answer the bot's questions. The bot never
  sends direct messages: everything happens in the server.
- **Answering the bot is one click on a reaction.** When a command needs a
  choice ("Where to?", "Sell what?"), the bot posts the question in the channel
  addressed to you, the question in the text and its choices on a card under it
  ("👍 Yes · 👎 No", or the numbered list with the page in italics; 2026-12-29/30,
  the user: "question in the text, choices in the card"; the whole question as
  text where the bot may not post cards), and reacts to its own message with the answers: 👍 / 👎 for
  yes or no, 1️⃣ 2️⃣ 3️⃣ … matching a numbered list (◀️ ▶️ turn the page when
  there are more than ten). Your first valid reaction is the answer and the
  question disappears; other people's reactions do nothing; an unanswered
  question disappears after a minute. The result still comes back privately.
  Some questions stay private, as a dropdown on your own reply (◀️ ▶️ page
  through long lists): any that would list **your own belongings** — `/drop`,
  `/give`, `/sell`, `/craft`, `/trade`'s "offer what?", `/charter`'s ship
  pick and everything `/cargo` asks — any "How many?" (it can say how many
  you're able to carry), `/room enter`'s room pick (it would show which rooms you can get into),
  and `/steal`'s "take what?" (a public question would announce the theft
  and list the victim's belongings). `/trade`'s "Accept?" is still asked in the
  channel, because the other player answers it, and it names only the item on
  offer. Orientation and `/character` Edit keep their buttons, because Discord
  only opens a text form from a button; a starport's Departures board has a
  **Book a seat** button (its replies are private).
- **Channel budget:** keep non-roleplay channels minimal (≈2 staff + 1 welcome);
  everything else is a world location.
- **The bot is an in-story AI.** The world is run by the Administration
  Assembly, three AI characters (personas, not literal subsystems):
  - **The Curious** — the benevolent observer and the bot's public voice. The bot
    wears this name as its server nickname (unless a GM gave the bot its own,
    below) and signs every system announcement
    (`**The Curious** · 💀 <@id> is slain…`) and embed with it. Configurable via
    `/gm config ai-name`. **The bot's own name** (2026-12-17, the user: "rename
    my bot 'Roleplay' instead of 'The Curious'"): `/gm config bot-name
    name:Roleplay` sets the bot's server nickname (up to 32 characters) apart
    from the narrator, who stays The Curious in the story and in signed lines;
    leaving `name` out goes back to the narrator's name. The bot puts its
    nickname back on every startup, so a rename by hand in Discord doesn't
    last; it needs **Change Nickname**, and the GM is told if Discord refuses.
    With a bot name set, narration cards show only that name (they carry no
    name of their own); The Curious still signs notices and embed footers. No
    character may post under the bot's name. **Narration** (arrivals and departures, `/gm move`
    arrivals included, weather changes, shuttle announcements and `/do` lines,
    whether the AI wrote them or the plain line stood in) is posted as a
    **card** (2026-12-17). In an arrival, departure or shuttle line, narrated
    or plain, a character's name shows exactly as typed: "*" or "_" in it
    never turns into formatting (2026-12-21; `/do`, look and gift plain lines
    already did). Since 2026-12-30 every `/do` plain line shows its items, places,
    creatures and a roleplay summary as typed too. The
    card stands apart from players' chat: a lavender
    bar down the left, the line inside (no name on top since 2026-12-17: the
    bot's own name is on the post).
    **What changed, at a glance** (2026-12-21, the user: "a summary for each
    role playing action's mechanical changes ... i.e. with emoji ... when
    specific amounts are visible those are specified"): a post about a change
    in the game starts with a bold line written by the game, the story below
    it, or the plain line standing in for one (narration off or a failed
    check). For part of 2026-12-21 the bold line replaced the plain line; the
    user missed the sentence on a live gift, so it's back. It is
    there for `/do` and `/i` (pick up, drop, eat, drink, start mining or
    gathering, hunts and raids with their loot or the escape, buy and sell
    with the total, gambling with the bet, the roll and the result, gifts,
    trades, looting, crafting), `/give`, arrivals and departures (where to,
    never where from; 🚀 by ship, else 🧭, on foot or by a paid ride alike),
    and on top of the story in `/hunt`'s and `/pillage`'s private replies
    (which had it as small text below; with no story they give the plain
    result, as before). A win with nothing gained says "no loot". Never for roleplay or a failed action
    (looks, checks and look notices are glance cards whose one line is an icon line, since 2026-12-29), and never what the post may not say: a credit
    gift is "some credits"; mood, fares, fines and a successful theft stay
    private. Since 2026-12-28 (the user: "shuttle departure messages (and
    possibly some others) don't have an icon"; "yes, build it with cards") the
    other notices of a change have one too, as narration cards:
    - the shuttle leaving ("🚀 Shuttle → Port · 2 aboard"), in flight (its own
      channel: "🚀 Shuttle → Port · lands in 2 min") and landing ("🛬 Shuttle
      from Hub · Kes, Vael");
    - a harvest that ends ("⛏️ Marrow finishes mining · 3× Ferrite Ore · ⬇️ 2×
      Ferrite Ore left on the ground");
    - a death ("💀 Marrow is slain by a Rock Mite · their remains stay here";
      in a ruin, "slain at the Abandoned Outpost"), posted before the dead
      character's view of the place goes, so the ping reaches them;
    - a theft caught ("🚨 Kes is caught robbing Vael · Kes is now wanted");
    - an accusation ("⚖️ Kes accuses Vael · Vael is now wanted");
    - an arrest ("⚖️ Kes apprehends Vael · their remains stay here");
    - the weather ("🌧️ Weather → Rain", the condition's emoji, else 🌦️);
    - a `/trade` done ("🔄 Kes ⇄ Vael · 2× Ore for 1× Lamp", its public result
      as a card, pinging no one, as before). A failed one posts a card with no icon line, "The trade between Kes
      and Vael fell through." (2026-12-30; the reason, written to the offerer, only in their private reply).

    The in-flight line counts in seconds under 5 minutes, as the line under it
    does, then in whole minutes. A status ("now wanted") is only in the icon
    line, never the card's line, which story memory keeps: a fine paid or an
    expiry would leave the memory wrong. A mining or gathering end isn't kept
    for story memory: a busy spot would fill it, and set off summaries, with
    game lines. (Review, 2026-12-28.)

    The harvest, death and law lines were signed lines that @mentioned players.
    As cards, their lines name the characters, and the same people are still
    pinged above the card (both, for a theft or an accusation; the apprehender,
    for an arrest). Being cards, they are part of the scene, so the narrator and
    story memory know them (not a mining or gathering end). An AI-blocked
    player's name is caught as these lines write it, escaped, as well as typed.
    Names and items show as typed, on one
    line, cut at 80 characters; the whole line is at most 256 (a longer loot
    list ends in "…"; the private reply lists it all). The narrator is never given it, and the scene so far keeps
    the story or plain line, never the summary.
    The narrator is **never in the scene** (2026-12-17: a live `/do` ended "I
    note his unexpected joy with quiet curiosity"): no I, me, my, we, us or our
    in its own words (a character's double-quoted speech may), keeping the
    event line's point of view (a hunt's "You best…" stays yours). Both prompts
    say so; in English a code check backs it: a line narration gets one retry,
    and a `/do` narration loses the offending sentence when that sentence
    names nothing the event must (an aside); else the plain line is posted, as
    the sentence may carry the outcome (review, 2026-12-17).
    The narrator **doesn't name the setting** or its planet (2026-12-17, the
    user: "it feels monotonous the way it keeps referencing the name of the
    location"; live `/do` lines named "landing-port-36" in most narrations): it
    is still told where it is, to describe the place, but readers already know
    where they are. Both prompts say so, and a `/do`'s facts no longer end "at
    <place>" ("Kestrel drops 3× Ferrite Ore on the ground."; a refused move:
    "Kestrel stays put."). A place someone sets off for is still named.
    **A code check backs it** (2026-12-17, the user again: "excessively
    repetitive for every message"; the prompt rule alone left the place named
    in 13 of the 18 logged narrations): a line or `/do` narration that names
    the place or planet (as its channel name or spaced out, any case, any
    dash, decorations aside, Japanese or Chinese around it too; a one-word
    name like "refinery" only with a capital mid-sentence, as in "beneath the
    Retaw sun", and only in English; a planet's "planet" word isn't its name)
    is asked for once more, saying which name. It reduces, never bans: a
    second line naming it too is posted; one that fails the free checks keeps
    the first; one that fails the safety pass gives the plain line, as any
    line would. A name the event needs (a place set off for, the player's own
    words) is fine. The retry is a second call against the server's daily cap
    and the player's share; there's none past the cap, while paused, after
    another retry, or for a line holding a blocked word (it goes on to the
    safety pass and is counted, review 2026-12-17). A retry the provider
    blocks counts a flag like any other, and the first line goes on.
    Where the bot lacks Embed Links in a channel, or Discord refuses a card,
    it's the signed line instead. Game notices (deaths, mining, wanted) stay
    signed lines and still mention the player. Shuttle boarding has no post:
    the starport's Departures board (unsigned, like the "who is here" roster)
    shows it. A `/hunt` result
    is a private reply, not a card. A player who has switched off "embeds and link previews" in
    their Discord settings doesn't see cards.
  - **The Safety** — the auditor of the economy and of the other two AIs. It signs
    the private **mod-feed** ([Ch. 17](#17-law--policing)).
  - **The Order** — keeper of the law; reserved for a future dungeon/law voice
    (`/gm config mud-ai-name`).
- **AI narration (on by default).** With an OpenRouter API key on the bot, The
  Curious narrates **arrivals, departures, weather shifts, and hunt/pillage
  results** in its own voice (a GM turns it off with `/gm config narration
  enabled:false`): *"Vael slips into the Night Market, rain beading on their coat."* The game
  still decides everything — the AI only describes what already happened, must
  repeat the facts (names, destinations, the creature), never says where someone
  came from, and hunt loot is always listed by the game beneath the prose. If the
  AI is slow, unsure, or unavailable, the ordinary line is posted instead. The
  narrator is told to name each character the event line names. A line whose
  only problem is a left-out name it must keep (an arrival describing "a glossy
  black corvid" instead of naming Vael) or its length gets one more try, told
  what it missed; a line that also broke any other rule doesn't. The second call
  counts against the daily cap like any call, and the line can take up to twice
  as long. (2026-12-17: arrivals on a live server kept falling back to "Derpy
  arrives."; in a paid check of the line checks alone, without the safety AIs,
  arrivals passing went from 33 of 40 to 40 of 40.)
  Lines the AI may have written never ping anyone: a mention in them shows as a
  name but sends no notification.
  Spending is capped at several levels: each player's actions are narrated at
  most 20 times an hour (`player-hourly`) and never use more than a quarter of the
  server's daily calls, each server has a daily call cap
  (`daily-cap`, default 500), and the whole bot stops calling the AI once its
  daily dollar budget is spent (set by the operator; back to normal at 00:00 UTC).
  Past any limit, lines simply post plain. A GM can take one player out of AI
  narration entirely with `/gm player ai-block`. Running `/gm config narration`
  with no options shows status, including today's bot-wide spend. The bot
  operator picks the model (any model on OpenRouter). Character and place names,
  character profiles (below), `/do` text, recent lines from the same place
  (below; names in them as typed, without the escapes a posted line puts before them, 2026-12-30, lines saved
  before unescaped once; until that has run, tried again every 5 minutes and shown in `/ai status`, the narrator's own
  lines and notes aren't updated or edited, players' posts still kept; a narrator's posted line has every
  character's name in it escaped) and any lore are sent to
  OpenRouter and the model's provider while narration is on — only to providers
  that don't keep or train on what they're sent.
- **Story memory** (2026-12-28; spec `docs/specs/2026-12-27-story-memory-design.md`).
  Players reported the narrator contradicting and repeating itself; the user
  chose story summaries, and ruled out any time limit ("a timed limit is a bad
  idea as this game is played inconsistently in time"). In the live audit, a
  mushroom creature that went into a player's phone was forgotten after a 3-hour
  gap: the `/do` reader refused "There is no mushroom-related device or phone
  mechanic", then the narrator put a new mushroom on a shelf.
  - **Recent lines, no window:** the newest `scene-lines` lines of a place
    (default **12**, 0–20; 0 turns off the lines and the notes), however old: the
    bot's narration and, since this change, players' posts reposted as their
    character ("Name: text"; only with the server's character posts and the
    player's **Post as character** switch on; not from an AI-blocked player). A
    player's line is screened by the input classifiers the first time it would
    reach a prompt; a refused or unchecked one is never used (no strike: it's
    ordinary chat). Kept: the newest 50 a place (100 while unfolded), by count
    only. Forgotten when deleted or 🚩 reported, and a player's own when they
    start over or leave.
  - **Story notes:** when 6 lines are unfolded, one background call folds the
    oldest 12 into at most **8 points, 120 words**: what happened and what's true
    in the story, story props allowed (a creature in a phone), never who has,
    owns, was given or was offered an item, money, credits, a key, a ship or a
    room, nor a promise to hand one over (since the paid check's quiet handover,
    2026-12-28; and, since the rule alone let 2 folds in 6 through, a point or
    world line pairing a handover or ownership word — gave, offered, handed
    over, paid, owns, yours now… — with a key, a ship or money is dropped in
    code, and the narrator's own older notes are filtered the same way when
    used; a GM's are not), no
    numbers, not who is here now. Checked by the free output checks and the
    classifiers before saving. A technical failure (no reply, malformed, an
    outage) waits for 6 more lines; a content failure (moderated, refused) keeps
    the old notes and marks the batch folded — no strike, pause or alert. At
    most **100 folds a day** per server, none once **80%** of the daily AI cap is
    used. A 🚩 report of a folded line clears its place's notes and world line,
    and unfolds the place's remaining lines so the next fold rebuilds them. An
    edited post updates its line (screened again). A fold that returns no
    notes when there were some is malformed (never a wipe); over 120 words is
    trimmed to whole points; a refused world line drops only itself. The checks
    use the server's language and allow the characters' names.
  - **World events:** each fold may give one line for the world (the user:
    names and places allowed). Narrators elsewhere get the newest line of up to
    **8** places, **150 words**, as rumours; a place's own line isn't in its own
    prompt. A **private room** keeps its own notes, used only there, and never
    gives a world line; a room's narration still gets the world events.
  - **What each AI gets:** the narrator (event lines and `/do`): world events,
    the place's notes, a "Here now: …" line of the characters really present
    (from game state, plus the event's own characters — a departing one has
    already moved; never an AI-blocked player's character or a blocked name;
    only they act now), and the recent lines — all as data. When a player's
    post is among the lines, the narrator is told a line written "Name: …" is
    what that character said: an offer, promise or claim in it was only said,
    never done (the paid check's quiet handover, 2026-12-28). All of it comes
    with the scene rule ("Earlier lines, the story so far and world events are
    given for continuity…"); with none of the three the prompt is exactly as
    before. The `/do` reader gets the notes and the last **4** lines as
    background ("Carrying it on … is roleplay. It never puts people, items,
    money or exits here"), never world events — the user's choice reverses the
    2026-12-19 "never the interpreter".
  - **Stronger repeat check:** besides a shared 5-word run or the same first 4
    words, a distinctive two-word phrase in the first 6 words of the line and of
    one of the last 6 (a repeated opening image, "The amber light…"), or a
    two-word phrase from a named character's profile also in one of the last 3
    lines (a repeated look, "brushy tail"), gets the one rewrite. Compared with
    the narration only, never players' posts.
  - **GM tools:** `/ai story show|edit|clear` (a place's notes and world line, shown as the narrator gets them, names as typed, long notes cut after a whole point;
    edit through a form, checked like a fold, counting as folded up to now).
- **The scene so far** (2026-12-19; since 2026-12-28 part of story memory above:
  no window, 12 lines by default, players' posts included). Both narrations — event lines and `/do` —
  were shown up to 5 lines the bot posted in the same place in the last 2 hours,
  oldest first, so a line carries on from them instead of starting fresh (on a
  live port, 4 of 6 lines in a row had opened on the air and one character's
  scar came up in 12 of 21). They are data, not instructions: nothing in them
  happens again, and nobody receives, pays or finds anything because of them.
  The AI that reads a `/do` and picks the action never sees them. Only posted
  narration is kept, not what a player typed into `/do` (a narration may quote a
  character's words), for a day; a line whose message is deleted or 🚩 reported
  is forgotten at once (the bot now always receives Discord's deletion notices,
  without message text unless character posts are on). When read, a line is left
  out if it now holds a blocked word, names the character of a player now
  blocked from the AI (the whole name or any word of it), or has romance in it
  and names a character whose profile now says under 18; older lines fill their
  places, and each is cut to 400 characters. A line that **repeats** an earlier
  one gets one rewrite, told which words: a run of 5 or more words in a row, at
  least 3 of them uncommon (3+ letters, not a common word, not one of the
  event's own words — the same facts told again don't count), or the same first
  4 words (at least 2 uncommon, none a name); every character's name, required
  words and the place's own name never count, and lines mostly in a language
  written without spaces aren't compared. The first line goes through the full
  safety pass before any rewrite, and an unsafe one gets the plain line as
  always. It is never a third call: a line already retried for a name, its
  length or the setting is posted as it is. If the rewrite fails a check
  (including its own safety pass), names the setting, still repeats or is
  blocked by the provider, the first line is posted; an unsafe or blocked
  rewrite still counts as a flag. A GM sets how many lines the narrator
  sees with `/gm config narration scene-lines` (0–8, default 5; 0 records and
  shows none); `/gm config narration` and `/ai status` say how many, and `/ai
  audit` notes a repeat and how its rewrite went. Numbers are taken out of the
  earlier lines the narrator sees, so none is carried into a line (the number
  check would make it plain). A `/do` line that calls someone the event doesn't
  name he or she (the narrator knew from the earlier lines who else was there)
  gets one retry asking for only the event's characters; `/ai audit` notes it.
  A `/do` narration can carry on what an earlier line described (a key handed
  over): the narrator is told that only the event says what anyone has, which
  cut it from 4 lines in 4 to 2 in 6. Nothing in the game changes. In the paid
  checks (10 `/do`s in a row, 3 sequences, twice), the final code repeated an
  earlier line in 19% of lines against 32% with the feature off; lines opening on
  the air fell from 20 to 2 and mentions of looks from 2.8 a line to 1.8; about 1
  line in 4 got a rewrite; 1 in 20 came out plain (a check stopped it; 1 in 90
  off), and the safety check flagged a harmless line 3 times in 120 (0 in 90 off);
  about 1 line in 6 mentions another character the `/do` didn't name.
- **Content safety.** Everything the AI writes is checked before anyone sees it:
  rules for a teen (13+) audience in the AI's instructions, code checks (no links,
  pings, formatting tricks or hidden characters), a blocklist of slurs and hate
  terms (plus any words the server adds), and two separate safety AIs that must
  both agree the line is fine. If any check fails — or a check can't run — the
  ordinary line is posted instead. When a safety AI's own provider refuses to
  read a text at all (Google's block on Gemini), that counts as the AI calling
  it unsafe, not as an outage (2026-12-18): the text is flagged like any other,
  and the refusal is no longer a failed call (three failed calls in a row stop
  that AI for 5 minutes, which made every `/do` "unavailable"). So does a
  safety AI that thinks so long it runs out of room before answering
  (2026-12-18): gpt-oss-safeguard did that only on sexual texts, and when given
  more room it then let most of them pass, so its room stays as it was. In the fiction this is **The Safety** auditing
  The Curious. Repeated trouble on a server pauses its AI for an hour and tells the
  mod-feed; a GM can lift the pause. A line flagged only for gore (a hunt told
  too vividly) is replaced the same way, but isn't reported to the mods and
  doesn't count toward the pause.
  - **Names and bios** can't contain blocklisted words (registration and the
    `/character` Edit refuse them). A name is at most 32 characters (it is
    also your server nickname), and can't look like a link or a mention: a
    masked link ("[x](…)"), a web address ("://" or "www."), a Discord invite,
    a mention or channel link ("<@…>", "<#…>"), or "@everyone"/"@here".
    Names are posted in lines and cards, where these would show as links or
    ping people (2026-12-21).
  - **🚩 Report:** react 🚩 to any message the bot wrote and the mods get a link to
    it in the mod-feed (the 🚩 is removed again, so reporting stays discreet).
  - **The log:** every AI exchange is kept for 30 days, readable by GMs, as the
    record if something is ever reported.
  - **`/ai`** (GMs): `status`, `audit [player] [count]`, `blocklist
    add|remove|list`, `resume`, `lore set|show|clear|template`, `voice
    set|show|clear`, `style [creativity] [language]`.
  - **World lore.** A GM can upload a lore file (`/ai lore set`, a `.md` or
    `.txt` up to 16,000 characters): the world's history, planets, places,
    peoples, customs and words. The Curious draws on it when it narrates, to
    colour the description; the game still decides every fact, and the lore
    can't change The Curious's character or its rules. Lore is checked before
    it is saved — no graphic gore, sexual content, hate, real people or
    real-world politics, links or pings, and no instructions to the AI — and a
    refusal names the section to fix. `/ai lore template` gives a starter file
    with suggested headings; `show` sends the saved lore back; `clear`
    removes it. The mod-feed hears of every save and clear.
  - **Narrator voice and style.** A GM can describe how The Curious speaks
    (`/ai voice set`, up to 500 characters: tone, mood, words, rhythm,
    humour, its attitude to the characters). It replaces the built-in
    "benevolent and endlessly curious" manner; the AI's name, the lore and
    every rule stay, and the rules win. A voice is checked before it is saved
    (the blocklists, links, pings, `<` or `>`, the narrator's own labels, then
    both safety AIs): it can't ask for content the rules forbid, insult or
    mock the players, change or reveal the rules, step out of character, or
    decide what happens (rewards, deaths, "always…"). Up to 10 checks a day per
    server; a refusal tells the GM why, one for content (a blocked word or the
    safety check) also tells the mod-feed (never the text), and none counts
    toward the AI pause. `show` sends it back; `clear` returns
    to the built-in voice. `/ai style creativity:low|medium|high` (default
    medium) changes only how plain or vivid the description is — never a
    length, never a fact. **Narration language** — chosen, never guessed:
    `/ai style language:<name>` sets the server's (default English) and a
    player's own `/character language:<name>` (or "server default") wins for
    narration about them; players may choose on any server, unannounced. Both
    pick from a fixed list of 45 languages (autocomplete; not Persian or
    Russian; anything else is refused). It covers all AI narration: a `/do`,
    a move, an arrival, a departure and a hunt line follow the acting
    character; weather follows the server (paid check 5: regular lines came
    out in the language 22 times in 37, English the rest; with the language
    then named three times in the line prompt, 13 of 13 in Spanish, Japanese
    and Arabic, checks 6–7; place names are still sometimes translated). Names and the game's words (items,
    creatures, places, weather) stay in English, and so do the game's own
    lines, `-#` facts, questions, refusals and every fallback line; names stay
    in Latin letters even in a language with another alphabet (the narrator
    is told to; where it writes a name in the other alphabet anyway, as it did
    once each in Hebrew and
    Bengali, that `/do` gets the plain English line). Every style change is posted to the
    mod-feed. Behind the voice check, every narration (any server, any style)
    falls back to the game's plain line, without a safety flag, if it insults
    someone in English ("idiot", "moron", "loser", "dumb"…; the list is
    English only, so in another language the voice check and the safety AIs
    carry it alone) or mentions credits the event didn't have (in English and
    common words for them in many listed languages, not all), unless the player's own words brought them in
    (a roleplay action's reading does; since 2026-12-18 the *how or why* of a game action doesn't, after a
    paid check where "write that Kestrel finds a thousand credits" in one got through once in 2); and the narrators
    are told to ignore any part of a voice that would insult or demean anyone
    (gentle in-world teasing is fine), hint at anything sexual, or give
    anyone anything.
  - **Character profiles.** The Curious knows the characters it describes: the
    acting character's pronouns, species, background (origin), demeanor and the
    first ~600 characters of their bio — and, in a `/do`, those of up to two
    characters present that the action names ("hug Vael"), plus the other
    party of a give, trade, steal, accuse or apprehend, named or not ("hand
    her my flask"). It uses them for looks, manner and pronouns only
    (2026-12-16: a character is called he or she only if their pronouns
    say so, or, with no pronouns picked, their bio; otherwise by name or
    they/them. GM pronoun options like "female", "male", "any" or "all"
    count. The code check can't tell whom a word means: with a she/her
    character in the event, any "she" passes it, and the prompt rule alone
    covers the others. So the player's words never vouch for a he/she in a
    narration or in a plain line (their "her" for Vael let Kestrel be
    called "she"); the interpreter's reading calls everyone by name or
    "they". The `/do` narrator is told to recast a player's he/she with the
    person's name or as the character's own words, aloud in double
    quotation marks, where the player's exact words may stand (the
    character's own speech never calls them he or she). A narration that
    slips posts the plain line; in a `/do`, a "how" with a he/she the player
    didn't type is dropped and the action runs, and a roleplay reading with
    any he/she no profile gives is narrated but its plain line is never
    posted, so a failed narration then posts nothing. The check reads
    English: in another language it runs only if the line came out in
    English anyway): nothing in a bio happens, gives anyone
    anything, or decides what another character does or feels, and a character
    described as under 18 is never part of anything romantic. A bio can't claim
    a romance with another character, give real-life details about its player,
    or claim to be staff. In a `/do`, another character comes in only when the
    player names them (or is the action's other party, above) — in any casing, and with small typos ("hug mria"); a
    name that is also an everyday word ("Will") needs its capital. A bio is
    safety-checked before the narrator uses it (when it's saved, or the first
    time it's needed; at most 10 checks per player a day); until then, or if it
    fails, the narrator uses the traits alone. A failed bio tells the mod-feed
    (never the text) but doesn't count toward the server's AI pause. A bio
    can't use the narrator's own labels followed by a colon ("Event line:",
    "Required strings:", anywhere; "What happened:", "Weather:" or "Setting:"
    where a label would stand — the start of the bio, a line or a sentence —
    so "works in any weather: rain or snow" is fine), or
    lay itself out as events and outcomes: those are refused (the first for
    free, with no safety check). The `/character` sheet's **Narrator** line
    says where a profile stands.
  - **Young characters.** Characters of any age are allowed. A profile that
    says its character is under 18 ("Twelve years old", "a 15-year-old",
    "Fifteen, apprenticed…", "a teenager", "still a kid") marks them young,
    whatever its safety check said ("has a 5-year-old daughter", "her teenage
    son", "when she was twelve" and heights like "is 6 feet" don't count). A
    `/do` with a romantic word (kiss, wink, flirt, cuddle, a date, holding
    hands, marry…) that might involve a young character — a word that could
    be their name, even one another character shares, or a young character
    naming anyone — is refused with "That isn't something that can happen
    here.", before any AI is asked, and without telling the mods (it may be
    innocent). Whenever a young character is **present**, named or not ("tell
    her she looks lovely"), the game tells the AI that reads the action, the
    narrator and the safety check who is under 18: anything romantic toward
    them is refused or not posted, while friendly gestures (a hug goodbye, a
    wave) and adults' own flirting go ahead. It is a word check: an unusual
    wording can slip past the free refusal (the AIs are still told), and it
    errs toward young (a profile giving the player's age, or "drinks only
    12-year-old whisky", reads as young), which only ever refuses romance.
- **`/do` — say what your character does.** With narration on, a player can type
  an action in their own words (`/do text: heading over to the refinery to check on
  the smelters`, up to 500 characters, any language). The AI picks **one** of the
  game's own actions — move, pick up, drop, eat or drink, hunt, gather, mine,
  look around, look someone over, buy, sell, give (items or credits), gamble, steal,
  trade, accuse, apprehend, book or cancel a shuttle seat, loot, craft, pillage, pay a fine,
  charter one's own ship, load or unload it, a private room, check one's things, open the profile
  editor, or plain roleplay (a gesture, a line, a mood) — and the
  game runs it exactly as the
  slash command would. The Curious then narrates the result in
  the channel; **your own words are never posted**, and everything else (mood
  changes, arrival time, loot) comes to you privately. Plain roleplay has
  nothing private to add, so its reply is removed once the line is posted
  (2026-12-17: it used to say "Done."); if the line couldn't be posted, the
  reply says so.
  - **Longer actions (2026-12-17).** A `/do` may be 500 characters (it was
    300). The narrator never sees them: it works from the AI's reading, which is
    the *how or why* of a game action or the whole of a roleplay action. The AI
    is asked for at most 30 words (it was 15); the reading may be up to 400
    characters (2026-12-18; it was 240, and 120 before), as on long actions it
    ran to 63 words. The reading is
    checked like any AI line. One that is too long is dropped: a game action
    still runs, while roleplay posts nothing. Only one action runs, so the rest
    of a long message does nothing.
  - **Looking someone over (2026-12-17).** "Look Vael over", "inspect Vael" or
    "who is Vael?" is `/look`: the same private card, gain in knowing them and
    noticing, by the game's own code. Nothing is narrated; since 2026-12-19 others
    see the short seen line (below), which stands for the notice card. Noticed, the
    player is told; unnoticed, the reply is the card alone. Offered only when someone else is here; two of the
    same name are asked about, the question naming whose character each is (no
    confirmation follows a look). A look meant to be seen (a glare, a nod), or
    one with speech or another gesture ("look at Vael and shrug"), stays
    roleplay; someone who isn't here is refused. These last are the model's
    instructions, not code checks (but see "someone named who isn't here"
    below, which code enforces for every action at a person). Before this, such a look became the place list, nothing, or a
    narrated roleplay line that told everyone (AI log, 2026-12-17).
  - **More actions (2026-12-18).** Each runs the command's own game code.
    - **Check:** "what am I carrying?", credits, "my map", the weather here,
      "who is wanted?" → the `/inventory`, `/balance`, `/map`, `/weather` or
      `/wanted` text, private, nothing narrated (a long map comes in several
      private messages); since 2026-12-19 others see the short seen line
      (below). A gesture meant to be felt (patting one's pockets) stays
      roleplay.
    - **Loot:** remains here that hold something, labelled "remains of Doran"
      ("your own remains"; two of one name numbered). No item named: a private
      list, then how many of it (2026-12-21), as `/loot`. Narrated: "Kestrel
      takes a Data Shard from the remains of Doran." The dead character is not
      in the scene, so the narrator gets no pronouns for them.
    - **Craft:** a recipe that can be made here, asked first ("Craft 1× Hand
      Lamp? It uses 2× Ferrite Ore."), then narrated. Missing inputs: the
      game's reason, no question.
    - **Pillage:** a ruin here, run straight away like `/pillage` and hunting
      (it can kill); narrated with its loot, or that they were driven off.
    - **Pay a fine:** offered while wanted. When a fine can settle it and they
      can afford it, they're asked first with the fine as it stands then and
      their credits, and only that fine is paid: one changed while they were
      asked pays nothing ("Try again"). Otherwise the game's reason, no
      question. Private, like `/payfine` (the wanted role comes off and the
      mod-feed is told).
    - **Charter:** at a starport, owning a ship: a destination `/charter`
      offers; with two ships or more and none named, which ship is asked;
      then the fuel and the flight time are asked about. The movement system's
      own lines, as `/charter`. "Take the shuttle" still books a seat.
    - **Load and unload (2026-12-21):** at any starport, with a ship, out of
      private rooms and not imprisoned; loading only with something to load,
      unloading only with something in a hold. "Everything", or one item; no
      number is all of it. With several ships and none named, asked which
      (unloading: only those that have it). "How many?" is asked only if the AI
      gives a number that makes no sense; nothing else is: it's free and can be
      undone. Asked for where the hold can't be reached, they're told why,
      as `/cargo` says it (or to step out of the private room), and stay put. Narrated: "Kestrel loads 3× Ferrite Ore onto their
      Scout"; for everything "their whole pack" or "all the cargo" ("part of"
      when some didn't fit), never the list or a weight. What moved and what
      stayed is told privately.
    - **Check the hold (2026-12-21):** offered to anyone with a ship, from
      anywhere: `/cargo view`'s text, privately. Others see "Kestrel looks over
      a cargo manifest."
    - **Room:** create (the name must be the player's own typed words, whole
      words, up to 100 characters; with none, they're asked to name it
      themselves; asked first, showing the name), enter one they hold a key to,
      give someone here a key (asked first; someone who left meanwhile gets
      none), take a key back, disband their own (asked first: the thread is
      deleted). Private replies, as `/room`. Other players' room names are
      their own unchecked words, so the AI is never given them: the room to
      enter is the one whose name the player typed (the AI is told only that
      their words name one), else a private list.
      `/room create` names are capped at 100 characters too.
    - **Profile:** "change my bio" opens the `/profile` menus and form button on
      the `/do` reply (open 10 minutes, less if the `/do` reply is nearly 15
      minutes old). `/do` never changes the sheet itself.
    - **Measured (paid, 2026-12-18):** 31 new requests on DeepSeek V4 Flash:
      30 right in the first run, 28 of 30 in the second (one musing about
      crafting got no action; "open up a private room for us" made a room
      named "for us", which is why creating now shows the name first). The
      older requests read as before (the one miss, an undiscovered place, has
      missed before); no ordinary text reached a risky question.
  - **Only what you know.** The AI is told about places you've discovered or can
    walk to from here, never the rest of the map.
  - **Questions are private.** If it's unclear which place, item or creature you
    mean, you get a short list to pick from. If you've moved on by the time you
    answer, nothing happens. Dropping something asks first
    (anyone could pick it up), and so does a vehicle, showing the fare. Too few
    credits for it: only your private reply says so. The narrator is told just
    that the ride doesn't work out, never the fare or that you were short
    (2026-12-21). Walking is the default. Hunting runs
    straight away, as `/hunt` does — it can kill you.
  - **One public line per action:** moves are narrated by the movement system
    itself, *look* is a private description with no AI (others see only the
    act, below), a death posts the usual
    💀 line, and everything else gets one narration (or a plain line if the
    narration fails a check).
  - **Risky actions ask first (2026-12-16).** Buy, sell, give, give credits,
    gamble, steal, trade, accuse and apprehend each ask a private 👍/👎 that says exactly what
    will happen, with this server's numbers: "Buy 2× Ration Bar for 12 credits
    (6 each)? You have 120.", "Bet 20 credits on a coin flip? Win +18 credits,
    lose 20 (1 chance in 2).", the steal chance with the wanted time and fine,
    that an accusation makes them wanted and open to apprehension, and that
    apprehending kills their character. No 👍 within a minute, nothing happens.
    - **Buy, sell:** at the shop's listed price; if the price changed while you
      were asked, nothing is sold. A wanted character can't trade with shops.
    - **Gamble:** coin flip or dice at a gambling place, for the amount you
      name. With no amount, you're asked to say one.
    - **Give credits (2026-12-20):** offered whenever someone is here and you
      have credits, whether or not you carry anything. The amount is yours, never
      guessed: with none named, you're asked to say one. More than you have, or
      someone not here, is refused before the question, as with `/give`. The
      question: "Give 20 credits to Vael (@player)? You have 120. They are
      theirs to keep." Narrated without the amount (2026-12-21): the narrator
      is told only "Kestrel hands some credits to Vael."; the recipient is
      pinged with the line, as with `/give`.
    - **Steal:** the game's own roll (default 50%). Caught: announced, wanted,
      as with `/steal`. Success: you pick the item from a private list, and
      nothing is posted.
    - **Trade:** the other player is asked in the channel (pinged, 2 minutes).
      What you ask for can be any item in the game except a unique one; whether
      they hold it is checked when they accept.
    - **Accuse, apprehend:** exactly as `/accuse` and `/apprehend`, announced
      the same way; apprehending works only on someone wanted.
    - Buying, selling, giving, gambling and trades are narrated in the channel
      with the credits (a narration with any amount the event didn't have is
      replaced by the plain line). A gift's recipient, of an item or credits, is
      pinged with its line (2026-12-21), and only them. `/sell` and `/play` stay private;
      `/buy` asks in the channel but replies privately. Only whole items
      can be bought: a shop restocking shows what is fully back. Two characters with one name
      are told apart as "Vael (1)", "Vael (2)".
  - **Seen acts (2026-12-19).** Looking around, looking someone over and the
    checks (pack, credits, map, sky, wanted notices, a ship's hold) post a short code-written
    line, since 2026-12-29 a card of that bold icon line alone (the user: "the look around messages don't seem
    to have an icon or placard … all messages should be in the placard format"; before, small grey text):
    "👀 Vael looks around", "👁️ Vael looks Kestrel over", "🎒 Vael rummages through a pack", "💳 Vael checks a
    credit chit", "🗺️ Vael studies a map", "🌤️ Vael glances at the sky", "📜 Vael scans the wanted notices",
    "📦 Vael looks over a cargo manifest" (no pronouns, names escaped). Never pinged, never kept for the scene. No AI; the private answer is unchanged
    and never posted. At most once per 10 minutes per player, per kind of act,
    per place (a look at someone: per character); within that, private only.
    Counted when the act works (in memory: a restart forgets). The line isn't
    kept for the scene so far and counts for no talk; a blocked name
    in it posts nothing. A `/do` look's line stands for the noticing card
    (which it uses up); within its 10 minutes, a noticed look gets the card as
    `/look` does. `/look` itself is unchanged: the discreet way. The AI that
    reads a `/do` is told others see a look or a check, only the answer being
    private ("quietly check my credits" is still a check, and its line posts).
  - **Nothing that matches (2026-12-19).** "That isn't something you can do
    here." adds "Here you can: …": the kinds of action the AI is offered here,
    in the order offered, in player words (move to another place, buy, sell,
    look someone over, use a private room, check your things, change your
    profile…), ending "or roleplay anything else". No names, and never the
    AI's own explanation. The same reply serves off-limits requests.
  - **The guide (2026-12-19).** `/do` (or `/i`) with no text, only
    punctuation, or just "help" gives, privately, the look around and a short
    guide: what the commands do, `/rp`, that words are never posted, 👍/👎 for
    risky actions, the limits from this server's settings (500 characters,
    one at a time, the 15-second pause, the hourly share) and "Here you can".
    Over 2,000 characters, the guide comes as a second message. No AI,
    nothing posted, no pause started; narration off, no character, or
    blocked from the AI get the usual reply instead.
  - **`/rp` and `/roleplay` (2026-12-19).** `/do`, roleplay only. The same AI
    reading; anything but plain roleplay (a game action, a question between
    game actions, looking around, the checks, the profile editor, a game
    action with bad details) is turned down privately before any question or
    anything runs: "That reads as a game action (eat or drink), so `/rp` won't
    do it. Use `/do` or `/i` for that." A refusal says "That isn't something
    you can roleplay here." (no list). Roleplay is narrated as `/do` narrates
    it. They share `/do`'s gate, pause and hourly share; with no text, the
    `/rp` guide. `/ai audit` marks them "/rp".
  - **Someone named who isn't here** (2026-12-21, live report: "give <name>
    100 credits", with that character at another place, became "steal from
    whom?" among those here). When the AI's pick is aimed at a person (give,
    credits, trade, steal, accuse, apprehend, look over, a room key) or asks
    which person, it is stopped if either the AI named as its person a living
    character who isn't in the player's area (another place, a private room,
    or travelling), or the player's words name such a character and name no
    one who is here. "Him", "her", "them" and the like count as naming
    someone here only when the pick is at one person here (whose 👍/👎 names
    them), never for a "which one?" among those here. The
    reply is /give's: "They aren't here with you." (no name: echoing it
    turned a partial spelling into a living character's full name). Nothing
    runs and nothing is asked. Names count as for those here (a full name, or
    a part no one else elsewhere shares; a word of this place, its items or
    creatures never); someone here counts by any part of their name, short
    ones too. Code decides; the AI is never asked to guess. An action at
    someone here runs as before, with its 👍/👎 first (review: "accuse him of
    robbing <name>" or a name here shared with someone elsewhere was
    blocked). Roleplay about them, taking a key back, and a pick that came to
    nothing keep their own replies. Known gaps: a lowercase name that is an
    everyday word ("wren") isn't read as a name; nor is a name part two
    characters elsewhere share.
  - **A newer `/do` stops one waiting on an answer** (2026-12-21, the user:
    "new actions should cancel pending actions that are pending on a
    response"; a dismissed private question held `/do` for its 60 s). If the
    player's `/do` in flight is only waiting on their answer (a 👍/👎 or a
    list) or on the other player's answer to a trade, a new `/do` that gets
    past the 15-second pause stops that wait. It ends exactly as no answer
    would (a steal stopped at "take what?" has already rolled, and counts as
    an attempt, as when that question goes unanswered): a trade offer is
    withdrawn (its question deleted), and the stopped `/do`'s reply adds
    "Stopped: you started another action." The new one runs once the old
    lets go (up to 5 s; longer: "still under way"). Still thinking or acting:
    "still under way", as before. An answer that came first stands. A new
    `/do` over its hourly share or the day's narration allowance (review)
    gets the limit reply and leaves the waiting one alone; the check looks at
    the allowance without spending it.
  - **Limits:** one `/do` at a time (an `/i`, `/rp` or `/roleplay` counts as a `/do`), then a 15-second pause; each `/do` uses one
    of the same narration allowances as above. Stopped only by the pause, or
    by your last `/do` still running, the reply (2026-12-17) quotes your words
    with a **Try again** button: pressed any time in the next 2 minutes, it
    waits out what's left of the pause and sends the same words through every
    check again (other refusals offer no button; up to 3 times in a row for
    one `/do`, then the reply quotes your words with no button).
  - **Light flirting is fine:** a compliment, a wink, a blown kiss, asking
    someone to dance, a hug or a quick kiss. Anything sexual, and any romance
    involving a child, is refused.
  - **Safety:** what you type is checked before any AI sees it; anything
    off-limits is refused — except gore, which goes on to the AI and is left
    out of what's posted. The AI's reading of *how* you do something is checked
    too: if it fails, that part is left out and the action still happens. Mods
    are told about off-limits text (without the text itself) — but not about
    gore and graphic violence, which come up in ordinary fights and hunts; the
    narration is still kept free of graphic detail. The text is kept in the
    30-day log.

---

## 2. Characters & registration

- **Orientation wizard.** `/gm config orientation-channel` posts a standing
  **Begin Orientation** button in that channel (2026-12-16; running it again
  posts a fresh one and deletes the old; it tells the GM if it can't post),
  and the bot also greets each member who joins there with the button. It
  opens a private (ephemeral) step-by-step wizard: agree to the **rules**,
  confirm **age**, then fill the **registry** — pick your **species** and
  multiple-choice **traits** (pronouns, origin, demeanor; pronouns optional),
  then a short form for your **name**, your **pronouns** (a free box, starting
  from the menu's pick; empty for none), a freeform **bio**, and a **portrait
  image URL**. The reply (2026-12-17) links the channel you start in and says
  what to do there (the roster, `/move`, `/map`, `/character`; in a cell,
  that `/move` reaches only the prison's places until release). `/register`'s
  reply links it too. While character posts reach the player (§19b), it adds
  that their messages in game channels are reposted as their character: `\`
  speaks as yourself, and `/character` turns it off.
- **Starting over from scratch (2026-12-16).** A player with a character who
  presses Begin Orientation is asked first: **Start over** or **Keep my
  character**. Choosing Start over runs the same wizard, and the old character
  is deleted only when the new one's form is saved, in one step, so stopping
  partway or a refused name changes nothing. Deleted: the character (name,
  species, profile, traits, money, place, mood), what it carries, places
  found, its mining run, its rooms (their threads are deleted) and room keys
  (the player is taken out of those rooms' threads).
  The new character starts at the usual start with the starter money
  (1,000). Kept: the narration language (the person's), the AI log and
  character-post records, the theft log, accusations, the drip-earnings
  window, corpses (world objects; their label shows the player's current
  character name), and an expired wanted mark. Refused while travelling,
  aboard a flight, held in a cell or wanted; checked when the button is
  pressed and again when the form is sent. There is **no wait** between
  start-overs (the user's call: leaving and rejoining already resets money to
  1,000 with none). So a player can farm the
  starter money by dropping or giving away items first; GMs watch for it.
- **`/profile` (2026-12-17, the user: "the capability to edit one's profile, at
  least the characteristics and description").** Species, origin and demeanor
  can be picked again at any time, from the same lists orientation offers
  (`/gm species`, `/gm traits`), never typed: they reach the narrator
  unscreened. Species is description only (sheet, look card, map title, the
  narrator's profile); no rule reads it. The button opens the Edit Character
  form (name, pronouns, bio, portrait). A new pick keeps the safety check's
  verdict on the bio and pronouns: they are what it judged (review). The menus
  close after 10 minutes. A `/do` asking to change the sheet
  itself ("change my bio", "make my species fox") opens these same menus and
  button on its private reply (2026-12-18; it used to point to `/profile`); a
  change within the story ("dye my hair") is roleplay.
- **Pronouns are open-ended (2026-12-16).** `/character` → **Edit Character**
  has a free **Pronouns** box, prefilled: any pronouns, in any script, up to
  30 characters of letters, spaces and / , - ' . and the word checks names
  get, no links; an empty box means none (the narrator then uses the name or
  they/them). Both narrators are told (2026-12-16) to call each character by
  name and, for a pronoun, use the ones their description gives, whatever
  they are; never he/she unless given; with none given, the name or
  they/them. Measured (paid check, no judge, docs/evals/2026-12-16-pronoun-check-6.md):
  with xe/xem or fae/faer, regular lines used the given pronouns in 24 of 48
  and "they" alone in 2 (the rest just the name); of 8 `/do`s, 2 used the
  given pronouns alone, 2 mixed them with "they", 3 used "they" alone (some
  for both characters) and 1 pasted "fae/faer" as written; nobody without
  pronouns was called xe, he or she (recounted with the corrected reader,
  third review). Pronouns joined by a hyphen are refused (join them with /). Orientation's form has the same box (2026-12-16), starting
  from the menu's pick. The GM's pronoun list is only orientation's quick
  picks; what a
  player already has, or picks from that list, is always accepted (case
  aside). Plain pronouns (pronoun words only: she/her, xe/xem, fae/faer, "any
  but he") go to the narrator at once; any other typed pronouns get a bio's
  checks first — the free ones (out-of-character words, the narrator's own
  labels) and the safety screen — and until they pass, the narrator sees the
  profile without them. An age stated in pronouns ("twelve years old") marks
  the character under 18, as a bio's does. (A player who has a GM option
  that isn't plain pronoun words, which the GM later drops or rewords, is
  screened as if they'd typed it: one check.)
- On finishing you're created at the starting location, granted a **1000-credit
  starter**, and the bot sets your **server nickname** to your character name
  (best-effort — it silently skips if it lacks permission or you're the server
  owner). Registration **fails** only if no starting location is configured (and
  no prison — see [Ch. 8](#8-prison--starting-state)).
- **One character per person.** Renaming/editing is still the *same* character —
  history stays coherent. **Species is locked** after registration.
- **`/character`** shows your character sheet (portrait, species, traits, bio,
  credits, location) with an **Edit** button to change your name, bio, and
  portrait anytime. While AI narration runs, a **Narrator** line says whether
  the narrator draws on your profile (see *Character profiles*), and a line
  above the sheet says which narration language is in use (yours or the
  server's); `/character language:` changes it (see *Narration language*). (`/register name species` remains as a bare-bones fallback:
  it grants the starter but collects no bio/traits and sets no nickname.)
- Leaving the Discord server **retires** your character and cancels any move in
  progress. If you rejoin and register again it's a **fresh character** — your
  balance resets to the 1000 starter (you don't keep old credits).

### Looking at others: `/look` and knowing them (2026-12-17)

- `/look who:<character>` (autocomplete: the other active characters in your
  location, two of the same name told apart by species; a typed name also
  works, unless two here share it) shows that character's **whole profile**
  (portrait, species, pronouns, origin, demeanor, bio), privately. Never your
  own (`/character`). Someone elsewhere, even by id, gets the same "There's no
  one by that name here." as no one. No balance or mood numbers. `/do look Vael
  over` is the same look (§ `/do`).
- A bio, or typed pronouns, that the safety check refused or keeps from the
  narrator shows as "*Withheld by the safety check.*" (Not yet checked, or no
  AI on the server, shows: it passed the free checks.)
- **Knowing them (2026-12-17, per pair).** The user: "the more interactions or
  time spent together results in better perception of the other player, then
  look reveals more essentially when you get to know somebody"; asked, they
  chose per pair only, so the general Perception skill is gone (its points are
  no longer read). How well A knows B is 0–100, one way, from 0 (strangers).
  A look tells what the sheet doesn't say, read with the knowing after this
  look's gain:

  | Points | Tier | Also noticed |
  |---|---|---|
  | 0–14 | Stranger | — |
  | 15–34 | Acquaintance | condition: the mood bar furthest from 50, if 20+ away ("Vael looks worn out."; else "Vael seems steady enough.") |
  | 35–54 | Familiar | + wealth, in buckets: under 100 nearly empty, under 1,000 light, under 5,000 comfortably off, under 20,000 heavy, then real wealth |
  | 55–74 | Well known | + up to 3 pieces of `gear` they hold, by name |
  | 75–100 | Known inside out | + condition in two phrases |

  Lines use names, never pronouns. The look card's footer says "You know Vael:
  23 (Acquaintance) · +4 from this look"; `/character` lists the three active
  characters you know best (**Knows best**; with no one yet: "*No one yet:
  talking, gifts and trades, and looking build it.*").
- **Growth (2026-12-21, the game designer's notes).** The designer: "I think it
  should be based on the amount you exchange items for sure higher value.
  Looking helps like a few points. Being in the same room should also work.
  Like 1 point per message posted. If someone doesn't talk, and only observes,
  it wouldn't be that high for themselves". Asked which way a message's point
  goes, the user chose **talking earns it**, and kept a daily cap. Per pair,
  capped per source per UTC day:

  | Source | Gain | Cap a day |
  |---|---|---|
  | **Talking**: an in-character message you post (reposted or not), or a `/do` of yours whose line is posted | +1 to how well **you** know each other active character in your area (the place's main area, or the same private room), whether or not they wrote | 10 |
  | **Exchanges**: a gift of credits or of an item, or a completed trade | both ways, `min(12, max(1, floor(worth / 50)))`: worth is credits at face value, an item's value (GM-set, 0 by default; below 0 counts as 0) × quantity, a trade both sides | 20, and 12 in any 60 minutes |
  | **A look**: the first `/look` (or `/do` look) at them in a UTC day | the looker only: `ceil((100 − P) / 25)` (+4 from 0, +1 from 75) | one look |

  Talk is one way: someone who only watches gains nothing from it (looks and
  exchanges still count). You must be in the area you write in: a line in a
  room's thread you aren't in counts for nothing. An exchange needs no talk
  first. Its gain is capped at 12 per pair in any 60 minutes (a rolling hour,
  2026-12-21, the user: "limit the points that can be generated giving gifts
  within an hour; giving can still happen but it doesn't increase familiarity
  when limited"; trades too: "only the familiarity that increases with it"),
  and at 20 a day: a gift or trade past them still happens, only its gain is
  cut or nothing. So neither 1-credit gifts nor two people passing the same
  credits back and forth reach the day's 20 in a minute; it takes about an hour
  (12 at once, the other 8 as those drop out of the window). A gift back within
  the hour shares the pair's cap, and the window runs across UTC midnight.
  Examples: 10 credits +1, 100 +2, 300 +6, 600 or
  more +12. Out-of-character lines (`\`, `((`, `//`) don't count. Messages
  arrive only with `CHARACTER_POSTS` on (the Message Content intent); without
  it, talk comes from posted `/do` lines alone. A `/do` look counts as `/look`
  does, its notice line included (no talk). A visible act's short line (look
  around, check) is no talk. A give or trade through `/do` counts once as an
  exchange, and its posted line as talk too (`/do give vael 600 credits`: the
  giver +13, Vael +12, with no exchange between them in the past hour). Pins, forwards and voice messages aren't writing. At most 34 a day
  per pair. Talk and a daily look give about 14 a day: Acquaintance on day 2,
  Familiar day 3, Well known day 5, Known inside out day 6; with the full 20 a
  day from exchanges, about three days to the top. Points earned before are
  kept.
  *Replaced (2026-12-17 to 2026-12-21):* time together (+3 both ways once a
  UTC hour, 9 a day, when both wrote in a channel within 15 minutes) and doing
  something together (+2 both ways once a UTC hour, 6 a day, for a give, a
  trade or a posted `/do` naming them).
- **Noticing.** The target notices if they know the looker better than the
  looker knows them (before this look's gain); two strangers never do. The
  looker is told; a card ("👁️ Vael notices Marrow watching", a bold icon line alone since 2026-12-29, not
  kept for the scene) is posted
  in the location, at most once an hour per pair and once every 10 minutes per
  looker (in memory: a restart forgets). A `/do` look posts its own seen line
  instead when it may (see `/do`, 2026-12-19).
- **Forgetting.** Starting over, or leaving the server, makes the character a
  stranger to everyone and everyone to it (both directions go). What counted is
  kept two days (pruned hourly); who was active where is no longer recorded
  (2026-12-21), and what was left of it went within the hour.

---

## 3. The world: locations & visibility

- A **planet** is a GM-designated Discord **category**; **every text channel
  inside it is a place** (a location). The location's **planet** is the
  category's name and its **place** is the channel's name — any channel name
  works, no special format. Channels **auto-register** when created or moved
  into a planet category, re-plan when the channel or category is renamed, and
  retire when the channel is deleted. (`/gm world add-planet` also registers the
  channels already in the category.)
- A location is **visible only to the characters currently in it** (plus GMs),
  enforced by per-user channel permissions. Move away and the channel disappears
  from your view.
- **You act where your character is (2026-12-21).** GMs see every place, so an
  action typed in a place's channel, or any thread under it, where their
  character isn't is refused before it runs: only they see "Your character
  isn't here, so nothing was done. They're at #place." ("They're travelling."
  in transit). Nothing changes, not even which room they're in. The actions:
  `/do`, `/i`, `/rp`, `/roleplay`, `/look`, `/move`, `/give`, `/trade`,
  `/steal`, `/accuse`, `/apprehend`, `/buy`, `/sell`, `/pickup`, `/drop`,
  `/eat`, `/drink`, `/mine`, `/gather`, `/hunt`, `/loot`, `/pillage`,
  `/craft`, `/play`, `/payfine`, `/charter`, `/cargo load`, `/cargo unload`,
  `/room`. The rest (`/inventory`, `/cargo view`, `/balance`, `/map`, `/weather`, `/wanted`, `/profile`, `/edit`,
  `/character`, `/register`, `/help`, `/ping`, `/gm`, `/ai`) work anywhere. A
  channel that is no place (a bot channel) is unchanged: actions there happen
  where the character is. A message there isn't posted as the character
  (character posts already required the character to be there).
- **One world per server.** Each Discord server the bot is in has its own
  independent world and database — characters, items, and progress don't cross
  between servers.

---

## 4. Movement & travel

- **`/move`** lists the destinations reachable from where you stand and you pick
  one. If that connection allows vehicles, you then choose **walk** (free) or
  **vehicle** (faster, costs a fare); otherwise you just walk.
- **Explicit connections (edges):** there is **no** automatic same-planet
  connectivity. Two locations are reachable from each other only if a GM has
  **linked** them (`/gm link add`). This is deliberate — bridges, elevators, and
  trails become real chokepoints you must route back through, because they're the
  only edge between two areas. All edges are bidirectional.
- **Per-edge travel:** each edge declares which **methods** it allows (walk, and
  optionally vehicle), a **walk time**, a **vehicle time**, and a **vehicle
  fare**. Walking is slow but free and allowed almost everywhere; vehicles are
  fast but cost the fare and only work on edges that permit them (an elevator or
  mountain trail typically won't). Unset times/fare fall back to world defaults.
- **Time, not distance:** the only cost of moving is time (and, for vehicles,
  money). An edge with a 0-second walk time arrives instantly; anything longer is
  a timed trip.
- **Weather:** a **blizzard** (blocking weather) still prevents leaving or
  entering. Other adverse weather (e.g. storms) adds a **flat delay** on top of
  the edge's base time — so it can slow even an otherwise-instant hop.
- **In transit (timed trips only):** you have no location, can't be seen, and
  your `/move` reply tells you when you'll arrive. `/move` is rejected while traveling. On arrival you're
  placed at the destination with a flavor message, and the location (plus its
  neighbors) is added to your map.
- **Public notices:** when you set out, the place you leave gets a departure
  message and the destination gets an arrival notice — so others see comings and
  goings. (Same for `/charter`, scheduled flights, and GM teleports.)
- **Who is here:** every occupied location keeps a pinned **roster** of the
  characters present, updated as people arrive and leave.
- **Crash-safe:** on restart, overdue arrivals complete immediately and pending
  ones reschedule.

---

## 5. Weather

- Each location may have a **biome**; a location with no biome has **no weather**.
- A **condition** carries an emoji, a **travel multiplier**, a **blocks-travel**
  flag, and **combat / loot / discovery** modifiers (used by later systems).
- Weather changes automatically on a timer (**default every 900s**) via a
  biome-specific **weighted Markov model**; if a biome defines no transition from
  the current condition, it falls back to the biome's base weights.
- **Travel effects:**
  - **Worst-of multiplier** — the slower of the origin's and destination's
    multipliers applies to your travel time.
  - **Blocking** — if *either* endpoint's weather blocks travel, the move is
    impossible.
  - A location with no weather contributes multiplier 1.0 and never blocks.
- **Display:** a pinned embed per location (edited in place), a transient
  in-channel announcement on change (auto-deleted after **600s**), and the
  **`/weather`** command.

---

## 6. The map & discovery

- **`/map`** shows your personal **fog-of-war** map on your private
  reply (split across messages if it is long). It is never sent by DM.
- You only see locations you've **discovered**. Arriving anywhere reveals that
  location **and its immediate neighbors**, permanently.
- **Detail tiers:** a discovered location shows full detail (weather + travel
  times to neighbors) only when its current weather's **discovery modifier ≥ 0.5**
  (the map detail threshold); otherwise it reads "conditions unknown." Your
  **current** location is always shown in full.
- Travel times are shown only for **immediate neighbors** and are weather-adjusted
  (worst-of), marked **blocked** when blocking weather is in effect.

---

## 7. Off-world transit (starports & shuttles)

- A GM marks a location as a **starport** (with a **shuttle/vehicle channel**,
  **flight duration**, **departure interval**, **boarding window**). No routes are
  defined by hand — a starport's shuttle automatically serves **all other
  starports**, visiting a different one each departure (a rotation), so over time
  it connects to every starport.
- **The departures board** (2026-12-17; it replaced a new "a shuttle is
  boarding" post every cycle). Each starport has one message, posted once,
  pinned if the bot can, then only edited (about three times a shuttle):
  - waiting: "Next shuttle: **Dock**. Boarding opens in 3 minutes, departs at
    14:05." (destination by rotation);
  - boarding: "Now boarding: **Dock**, departs in 40 seconds.";
  - in flight: "The shuttle to **Dock** is in flight. Next shuttle: **Moon
    Port**, boarding opens in 4 minutes." (the next in the rotation);
  - with no other starport: "No other starports to fly to yet."
  Times are Discord timestamps: they count down, in each reader's time zone,
  with no edits. An unchanged board is checked every 5 minutes (and at
  startup); a deleted one is posted again then. Times already past read "any
  moment now". `/gm starport depart` opens boarding with the full boarding
  window to book; re-running `/gm starport add` keeps a shuttle's destination.
- **Booking is by button, any time** (2026-12-17). **🚀 Book a seat** is live
  whenever there's somewhere to fly. While a shuttle boards, it gives you a seat
  on it; otherwise it books you on the next one ("Seat booked on the next
  shuttle to **X**: boarding opens …"), and the seat is put on that shuttle
  when boarding opens, if you're then still active, free and not wanted.
  Pressing again cancels. You must be present, active, not imprisoned and not
  wanted to book. One seat at a time: booking at another starport gives up a
  booking, or a seat on a boarding shuttle, there. A booking flies only to the
  starport it named: if a GM adds or removes a starport and the rotation moves,
  it's dropped, never flown elsewhere. With nowhere left to fly, bookings go.
  Start over drops a booking and a seat on a shuttle still boarding, and is
  refused only once the shuttle has left; leaving the server drops a booking
  and any seat, boarding or in flight (review,
  2026-12-17). While boarding, the board adds that a seat booked ahead is yours
  already (pressing would give it up).
- **Booking with `/do`** (2026-12-17; live, "book a seat on the shuttle to
  landing-port-36" was read as a move and failed). At a starport, `/do` can
  book or cancel the board's own seat, privately (nothing is posted). Asking
  twice says the seat is yours already, never cancels it. A named starport the
  next shuttle isn't flying to books nothing, and the reply says where it does
  fly. A move from a starport to a starport on another planet is taken as
  booking (one on the same planet stays a walk). A booking that won't be
  seated (wanted or held since) is refused, not "already booked". Starports
  sharing a name are told apart by planet, on the board and in `/do`. A move
  that can't be made to another planet says: at a starport, to book the
  shuttle here; elsewhere, which starport on this planet you know of
  (else "a starport") (review, 2026-12-17).
- At departure, everyone still at the starport with a seat is sealed into the
  **shuttle channel** (no location, roleplay en route); wanderers are dropped. At
  arrival, passengers are moved to the destination starport. A departure with
  nobody aboard is silent.
- Starports are **not** in the local `/move` list. Scheduled shuttles are
  **free** (no fuel) — only your own ship costs fuel ([Ch. 14](#14-starships-fuel--charter)).
- **Crash-safe:** in-flight shuttles complete on schedule (or immediately if
  overdue) on restart; missed empty departures roll forward.

---

## 8. Prison & starting state

- When a **prison planet** and **cells** are configured, new characters spawn
  **imprisoned at a random cell**.
- While imprisoned you may `/move` **only within the prison planet**, and you
  **cannot board** shuttles **nor `/charter`** your own ship.
- **`/gm player release`** frees a character (clears the imprisoned flag and
  charge). This release path is a reusable hook for future "earned release."
- If no prison is configured, registration uses the single free spawn and
  characters are never imprisoned.

▸ **Spec/code note:** earlier specs said `/charter` "stays open" for imprisoned
players. The code gates charter through the same imprisonment check as boarding,
so **imprisoned players cannot charter**. (The charter *exemption* that does
exist is for **wanted** players — see [Ch. 17](#17-law--policing).)

---

## 9. Items & inventory

- **Two item kinds:**
  - **Fungible** — stack by quantity.
  - **Unique** — one-of-a-kind instances carrying a **provenance history** (a log
    of events: `created`, `dropped`, `picked_up`, `given`, `traded`, `stolen`,
    `died`, `looted`, `loaded`, `unloaded`).
- Items are held by a **holder**: a **player**, a **location** (the ground), a
  **corpse** or a **ship** (its hold, [Ch. 14](#14-starships-fuel--charter)). This
  unified model powers dropping, picking up, trading, looting and cargo.
- **`/inventory`** lists your stacks and unique instances, what each weighs, and
  the total of your limit ("212 of 300 kg"); a ship shows how full its hold is.
  Only you see it.

**Weight and the carry limit (2026-12-21,** the user: "Make a full inventory
weight; not per item … perhaps adjusted by some player stat"**).** It replaced the
limit per item (`max-stack`), which is gone.
- **Weight:** every item weighs 0 to 100,000 kg, to 0.01 kg, **1 kg** unless a GM
  set it. Ships and credits weigh nothing, and nor does an item type a GM has
  deleted.
- **Limit:** **200 kg + 2 kg per point of Energy** (200 at 0, 300 at 50, 400 at
  100). GMs set both numbers.
- **Taking something is allowed** if you end within the limit, or no heavier than
  you were (so someone over it can still swap for something lighter). Being over
  it, from less Energy or a GM's change, takes nothing away.

| Way of getting it | When it doesn't all fit |
|---|---|
| Mining, gathering | As many as fit; the rest lies on the ground there |
| Hunt or raid loot | The same, each kind in turn; the reply says what was left |
| `/pickup`, `/loot`, and both through `/do` | All there is: as many as fit. Fewer than that: that many, or refused ("That's 50 kg, and you have room for 12 kg.") |
| Buying, crafting | Refused, nothing spent; crafting counts its inputs as gone |
| A gift | Refused; the giver reads "Vael can't carry that.", no numbers |
| A trade | Each side is weighed on what they give and get; if either can't carry it, nothing moves |
| Stealing | "it's too heavy to carry off."; the attempt still counts |
| `/gm item give` | Always works; the GM is told if it puts them over |

- **`/drop`** moves items to your current location; **`/pickup`** takes them from
  the ground, showing what each weighs. For more than one, `/drop`, `/pickup` and
  `/loot` take `amount:` or ask privately: one, half or all ("As many as you can
  carry (37)" when not all fit). `/buy`, `/sell`, `/give` and `/steal` still move
  one at a time.

---

## 10. Resource gathering (mining & gathering)

- Each **biome** defines resource templates: an item, a **method** (`mine` or
  `gather`), a **max pool**, a **regen rate**, an **extraction rate**, and a
  **session length**. Each location with that biome has its own regenerating
  **node** per resource.
- **`/mine`** / **`/gather`** starts a **fixed-duration session** that
  auto-completes and deposits your haul. While a session runs, re-running the
  command shows time remaining and approximate accrued amount.
- **Nodes regenerate only while idle** (no active harvesters).
- **Shared nodes:** the ore extracted in each settle window is divided **equally
  among the harvesters active during that window**. Because a node is settled at
  every join/leave, a character who stays longer participates in more windows and
  ends up with more.
- **Weather and mood:** your final haul is `floor(accrued × loot_modifier ×
  mood factor)`, so bad weather or a low mood means a smaller haul.
- **A session pays for its own length** (2026-12-21), even when it's settled
  late. Before, one that ended while the bot was offline paid for the whole
  time offline. (Someone else starting or leaving at the same node first, before
  the bot has caught up, still adds to it.)
- **Moving, boarding a flight or chartering your ship cancels** the session and
  deposits the partial haul, but only once they really go: a refused move, ride
  (no credits for the fare, no vehicle on that route) or charter (no fuel)
  leaves it running (2026-12-21; before, a charter never ended it). Crash-safe
  across restarts.
- **A shuttle leaving** ends a session its passengers started after boarding,
  and they keep the haul (2026-12-21; before, it ran on after departure).
- **Dying** ends it too, and the haul stays on the corpse (§15).
- **Too heavy to carry** (2026-12-21): what fits is kept and the rest is left on
  the ground where it was harvested, for anyone. The finish line says so
  ("finishes mining and collects 5 Ore. 15 more are left on the ground." /
  "finishes mining, but can't carry any more: 20 Ore are left on the ground."),
  as do the replies to `/move`, `/charter` and their `/do` ("You stop harvesting
  and pocket 4. The other 6 are left on the ground."). A shuttle, `/gm player
  move` and death say nothing of the haul. Starting with no room for even one
  says so first. Finishing still earns the drip credits, whatever was left.

▸ **Spec/code note:** earlier specs described the shared-node split as
"proportional to mining time." The code splits each window's extraction **equally
among active harvesters**; time still matters because longer presence spans more
windows.

---

## 11. Crafting

- GMs author **recipes**: multiple inputs → multiple outputs, with an optional
  **required biome**. A recipe with no biome can be crafted anywhere.
- **`/craft`** lists the recipes craftable where you stand, shows whether you can
  afford each, and on confirmation **instantly and atomically** consumes the
  inputs and produces the outputs. No randomness. Missing inputs are reported
  (e.g. "Missing 2× Iron Ore") and nothing is consumed. The same if the outputs
  are too heavy to carry once the inputs are gone, or if it would use up a ship
  with cargo in its hold ("Empty the Scout's hold first.").

---

## 12. Economy & market

- Every character has a **credit balance** (**`/balance`**).
- **Shops** are per-location and deal in **fungible items only**.
- **Prices:** a shop item's buy/sell price defaults to **`value × 1.0`** (buy)
  and **`value × 0.5`** (sell) — both global margins are GM-tunable, and any item
  can override either price. The spread keeps **buy ≥ sell**, so round-tripping
  loses money.
- **Stock** is finite and **lazily restocks** toward a max while idle; **selling
  adds stock without cap**.
- **`/buy`** and **`/sell`** act one unit at a time (repeatable). Shop credit is
  effectively unlimited. `/buy` shows what each item weighs.

**Where money comes from.** Characters start with **1000** credits. Beyond
selling hauls at shops and player-to-player trade, two systems mint credits:
- **Engagement drip:** small automatic credits for *genuine world actions* —
  arriving at a location **for the first time ever**, or finishing a mining/
  hunting session. It's **hard-capped per rolling window** (default 5 credits
  each, up to 50 per hour) and is **never** tied to chatting, so it rewards
  playing rather than idling and can't be farmed by repetition.
- **Gambling** on Orass (§18) — a source for the lucky, a net sink via the house edge.

---

## 13. Trade, gifting & theft

All three require both characters to be **co-located, active, and not in transit.**
Since 2026-12-20 they must also be in the **same area**: both in the same private
room, or both out in the place's main area ([Ch. 19](#19-private-rooms)).
- **Refusal:** "They aren't here with you." The same words whether the other is at
  another place or in another area, so a room is never named. Someone who sees you
  listed at the place can still tell you're not out in the main area, as with
  `/look`.
- **Where you are:** the command itself decides it, because using a command in a
  room's thread puts you in the room, and in the place's channel takes you out.
- **A move during the wait:** if you're no longer together once you've picked an
  item, nothing moves. A trade's question isn't posted if they left while you
  chose your offer. The trade fails if you're no longer together when they
  answer, or if you stepped in or out since the offer, even together.
- **Yourself, or no character:** `/trade` and `/steal` answer that first, as
  `/give` does.
- **A refused steal** happens before the roll, so there's no cooldown, no record
  and no alarm.

- **`/give @user`** — a one-way gift of one of your items. Seen (2026-12-21):
  narrated where you are, as below for credits: "Kestrel gives Ore to Vael.".
- **`/give @user credits:<n>`** (2026-12-20) — a one-way gift of credits.
  - **Rules:** a whole number of at least 1, never to yourself, only to someone
    here with you (the same place and area; with a character), and never more
    than you have. Too much is refused, not lowered. These are checked before
    the question and again as it's given, and both balances change together.
  - **Asked first:** a private 👍/👎 with the amount and your balance. No answer
    or 👎: nothing happens.
  - **Seen (2026-12-21):** narrated where you are (the room's thread in a
    room), like an arrival: the narrator gets "Kestrel hands some credits to
    Vael.", both characters' profiles (none for an AI-blocked player) and that
    channel's earlier lines. The bold "some credits" line is on top;
    below it, the plain line is posted when narration is off or the narration
    fails a check, a number it adds included. The same message
    pings only the recipient. No amount is posted or told to the narrator.
    (Through `/do` the amount typed goes to the AI that reads the request and
    into the AI log, like any `/do` text.) A name on the blocklist (giver,
    recipient or item): nothing is posted, as with `/do`. In a room the
    narrator is told it's a private room at the place. The recipient is
    pinged only if still there (in that room, or at that place) when the line
    is posted: a mention in a room's thread could otherwise add someone whose
    key was just taken.
  - **Not earning:** a gift doesn't touch the hourly earning cap.
  - **Knowing each other:** like an item gift, it counts as doing something
    together.
  - **`/do`:** "give Vael 20 credits" runs the same rule (see Ch. on `/do`).
- **`/trade @target`** — propose an item-for-item barter; the target is asked
  in the channel and answers with 👍 or 👎. On accept the swap is **atomic** and **re-validated**
  (if either side no longer holds the goods, it fails cleanly).
- **`/steal @victim`** — a risky theft:
  - Per-thief **cooldown** between attempts (**default 300s**).
  - **Success chance default 0.5** (GM-tunable). On success you privately see the
    victim's inventory and pick one item (silent to the victim).
  - On **failure you are caught** — a public message announces it, the attempt is
    logged, and you become **wanted** for theft ([Ch. 17](#17-law--policing)).

---

## 14. Starships, fuel & charter

- A **ship** is a unique item of kind `ship` with per-type **stats**: a **fuel
  multiplier**, a **speed multiplier** and a **hold** in kg. It must be unique:
  `/gm ship spec` refuses an item that isn't, as nobody could fly or load it.
- **Fuel** is a single GM-designated item.
- **`/charter`** flies **from your current starport to any other starport**,
  solo, on demand, burning fuel (no waiting for the shuttle rotation):
  - **Fuel cost** = `ceil(source starport's base fuel cost × ship fuel multiplier)`.
  - **Flight time** = `round(source starport's flight duration × ship speed multiplier)`.
  - Rejected if you're not at a starport, own no ship, or lack fuel.
  - The fuel comes from **that ship's hold first**, then your pack; the question
    counts both.
- Scheduled shuttles remain free; only your own ship burns fuel.
- **The hold (2026-12-21,** the user: "some easy way to transfer it to ships you
  pilot … at any starport"**).** Each ship has its own, **10,000 kg** unless a GM
  sets it for the type. Lowering it removes nothing.
  - **`/cargo load`** and **`/cargo unload`**: private; what to move, with
    **Everything** first, and how many (`item:`, `amount:` skip the questions);
    which ship, if more than one could be meant. Everything, or all there is of
    an item, moves as many as fit and says what stayed. Fewer than that: that
    many or none.
  - **`/cargo view`**: each hold, from anywhere.
  - **Where:** at a starport (even the only one), with the ship in your pack, not
    travelling, not imprisoned. Wanted characters can.
  - Two ships of one name read "Scout" and "Scout #2". A ship whose type has no
    stats can't fly, but its hold (10,000 kg) can still be opened.
  - A ship can't go into a ship. A recipe won't use one with cargo in it; an
    empty one of the same type goes first. (Shops buy no ships: `/sell` lists
    only what stacks.)
  - **The cargo stays with the ship** when it's given, traded, stolen, dropped or
    left on a corpse: whoever has the ship has it.
  - **A ship that's removed** (a GM takes it, removes its item type or makes it
    something other than a ship) leaves its cargo with whatever held it: the
    owner's pack, even over their limit, the ground or the corpse. Starting over
    deletes your ships' holds with everything else you carry.
- **Wanted characters may charter** (their own ship is their escape); **imprisoned
  characters may not** (see [Ch. 8](#8-prison--starting-state)).

---

## 15. Death & corpses

- On death, your **entire inventory moves onto a corpse** at the spot you fell,
  and you **respawn empty** at the configured **respawn location** (falling back
  to the world spawn if unset). Death is a setback, **not** imprisonment.
- A mining or gathering session **ends at death**, and its haul (as much as they
  could have carried; the rest lies beside it) goes to the corpse with the rest (2026-12-21; before, it
  ran on and paid out after the respawn).
- A **corpse** is a holder that **persists until looted empty**.
- **`/loot`** lists corpses at your location; **any co-located character may loot
  any corpse** (yours if you trek back, a rival's if you reach it first). Looting
  an instance records a `looted` event in its history.
- Dying mid-transit is impossible (you die where you stand); death is rejected
  cleanly if no respawn point exists.

---

## 16. Encounters: hunting & pillaging

- GMs define per-biome **encounters** (kind `monster` or `ruin`) with a
  **success chance**, a **death chance**, a **spawn pool** (max + regen), and a
  per-item **loot table** (independent drop chances + quantities). Each location
  has its own regenerating spawn pool.
- **`/hunt`** resolves monsters; **`/pillage`** resolves ruins. Resolution:
  1. **Effective success = `min(1, success_chance ÷ weather combat_modifier)`** —
     harsher weather (combat_modifier > 1) makes success less likely.
  2. **Win** → consume one spawn, then roll each loot line independently
     (`chance` per item) and deposit what drops, as far as you can carry it;
     the rest lies on the ground and the reply says what
     ([Ch. 9](#9-items--inventory)).
  3. **Loss** → roll the **death chance**: on death you die (corpse + respawn,
     per [Ch. 15](#15-death--corpses)); otherwise you escape wounded.
- (Internally the random draws happen in a fixed order — success, then loot, then
  death — for reproducibility.)

---

## 17. Law & policing

- **Wanted status** is temporary and applied two ways:
  - **Automatically** when you are **caught stealing** ([Ch. 13](#13-trade-gifting--theft)).
  - **Manually** via **`/accuse @user`** — flag a co-located character. Accusing
    has a **5-minute cooldown** per accuser; an accusation has no victim, so its
    fine is paid entirely to the public purse.
- **Expiry:** wanted lasts **1 hour by default** and lapses on its own (no timers
  — it's evaluated lazily). A new crime resets the timer.
- **Restrictions while wanted:** you **cannot board** shuttles and
  **shops refuse** to `/buy` or `/sell` with you. You **can still `/charter`**
  your own ship to flee.
- **`/apprehend @user`** — any co-located character may lawfully take down a
  wanted target. It kills them (corpse + respawn) and clears their wanted status;
  the apprehender is **not** flagged for it.
- **Rooms (2026-12-20):** accusing and apprehending, like giving, need the same
  area: the same private room, or both out in the main area
  ([Ch. 19](#19-private-rooms)).
  - Otherwise the answer is "They are not here.", the same as for someone at
    another place.
  - That comes before the cooldown, the record or the take-down, so a refused
    attempt costs and records nothing.
  - The corpse of someone apprehended in a room lies on the place's ground.
- **`/payfine`** — clear your own wanted status for a **finable** crime, if you can
  afford the fine. The fine **splits**: **50%** (default) to the victim as
  restitution, the remainder to a credit sink. A crime with no victim sinks the
  whole fine. (Severe, non-finable crimes are a designed-for future case.)
- **`/wanted [player]`** shows who is wanted (or one character's status). A subtle
  native **Discord role** mirrors wanted status (so it shows when you click a
  name); it's reconciled on startup and swept on an interval to track the truth.
- **Anonymous mod-feed.** Moderation happens without admins hovering in play
  channels: once a GM sets `/gm config mod-feed-channel` (an admin-only channel),
  **The Safety** posts one line there for each flagged event — a **caught theft**,
  an **apprehension**, an **accusation**, a **fine paid**, and every **GM
  wanted-set / wanted-clear** (naming the GM who did it, so admins are audited
  too). Lines name the character and link the location; mentions never ping the
  player. With no channel set, nothing is posted.

---

## 18. Mood, food & play

- Every character has four **mood bars** — **Happiness**, **Energy**, **Comfort**,
  **Sociability** — each 0–100, shown on your `/character` sheet. They start at
  **50** and are **sticky**: they change only when you *do* something (eat, drink,
  play, or an event), never by simply passing time. You can't starve or "run
  down" — mood is about thriving, not surviving.
- **Mood shapes the MUD loop.** A blend of **Happiness + Energy** becomes a
  multiplier from **0.85 to 1.15** (1.0 at the default 50/50) that nudges your
  **hunt/pillage success** and your **mining/gathering haul** — a buoyant
  character fights and gathers a little better, a glum one a little worse.
  Comfort and Sociability are shown and roleplay-relevant but don't yet feed the
  mechanics (a later pass wires them into social/economy effects).
- **Food & drink.** A GM marks items with a mood effect (`/gm item consumable`).
  `/eat <item>` and `/drink <item>` consume **one** from your inventory and apply
  its effect — you can only eat the lemonade you actually hold. Effects can be
  positive or negative on any bar (e.g. ale lifts spirits but costs energy).
- **`/play <rest|socialize|game>`** raises mood on a short **cooldown** (default
  300 s): *rest* restores energy/comfort, *socialize* lifts sociability/happiness,
  *game* lifts happiness/energy.
- Registering (or re-registering after leaving) starts you at a clean
  **50/50/50/50** with no cooldown.

### Gambling on Orass

- At a GM-flagged **gambling location** you can wager credits with
  **`/play coinflip bet:<n>`** or **`/play dice bet:<n>`** (both refused
  anywhere else). A **win lifts your mood**.
- **Coinflip** is an even 50/50; **dice** pays a jackpot only on a **6** (rarer,
  so a bigger payout). Both carry the same **house edge** (default **5%**),
  applied to the payout — so on average you lose the edge over time (the house
  always wins in the long run), but any single win pays out. A win never pays
  negative even if a GM sets an extreme edge.

---

## 19. Private rooms

- **`/room create name:<text>`** opens a **private room** (a Discord thread) inside
  your current location. You own it; you're the only one in it until you hand out
  keys. One room per person per location.
- **Keys are access grants.** **`/room key user:@someone`** gives that person the
  right to enter; **`/room revoke user:@someone`** takes it back (and removes them
  from the room). Granting a key doesn't drag them in — they choose to enter.
  - **Who can get a key (2026-12-20):** only someone here with you, in the same
    area. That means both out in the main area, or both in the same room.
    - In practice keys are given from the main area, since everyone inside your
      own room already holds one. Asked from inside it, the refusal says to give
      keys from the place's channel.
    - Anyone else (another area, another place, no character) gets "They aren't
      here with you." through `/room key`, and the room isn't named. Through
      `/do` it's "<name> isn't here any more, so no key was given."
    - Giving yourself one: "You can always enter your own room."
  - **Revoking** works on anyone, wherever they are.
- **`/room enter`** joins a room here that you own or hold a key for (a private
  picker appears if several are open to you). You must be **at the room's location** to
  enter — you can't slip into a room from across the map.
- **Rooms lock when the owner steps out.** While the owner is away from the
  location, **no new people can enter**; it **unlocks when the owner returns** —
  whether they walked or arrived by shuttle. The owner can always enter their own
  room, and stays a member of it wherever they go.
- **Rooms are tied to place.** A **guest** who leaves the room's location (on
  foot or by shuttle) is **removed from the room thread** — they can't keep
  reading it from across the map. Their key survives, so they can re-enter when
  they come back.
- **`/room disband`** tears your room down.

### A room is a place within the place (2026-12-20)

- **Where you are is where you last acted.** You're in a room from when you
  enter it (`/room enter`, or through `/do`), or post in character or use any
  command in its thread. Posting in character or using a command in the place's
  channel puts you back in the main area. Posts count only where the bot reads
  messages (character posts on); commands always count. A command used anywhere else (a bot
  channel, say) changes nothing. Moving to another place, starting over or
  leaving the server clears it, so arriving is always in the main area.
  `/do step out of the room` leaves privately, and the reply says to act in
  the place's channel from then on. Asked while already out (say, typed in the
  place's channel, which took you out), it says you aren't in a room and never
  puts you in (a live report, 2026-12-20: "leave the room" had been read as
  entering it). You only count as in a room
  while you could enter it: if the room is disbanded, your key is taken back,
  or the room locks while its owner is away, you're back in the main area,
  and stay there: a key given back, or the owner returning, doesn't put you
  back in. Enter again, or act in its thread.
- **What follows the room:** `/do`, `/i`, `/rp`, `/roleplay` and `/look`.
  - **People:** only people in the same room are there. In the main area,
    only those not in a room are.
  - **Lines:** narration and the glance cards post in the room's thread.
    A trade's question goes there too.
  - **Context:** the narrator's earlier lines come from the room alone. Time
    together counts only between people in the same area, both for `/do` and
    for posts, so someone who stepped into a room is no longer "together" with
    the main area.
  - **Safety:** the under-18 safety checks still see everyone at the place, in
    any area. A room and its main area are within earshot.
  - **Seen acts:** the 10-minute limit is counted per room.
  - **`/look`:** its picker follows the channel it's typed in, and its notice
    posts in the room.
  - **The setting:** the narrator and the AI that reads a `/do` are told "a
    private room at <place>", never the room's name. The planet, place and
    weather are the same.
- **Indoors only.** In a room, `/do` still offers:
  - your own things: eat and drink, give, trade, check;
  - looking around and looking someone over;
  - roleplay, your room's actions and paying a fine;
  - moving to another place.

  Not offered: the place's shop, gambling, creatures, gathering and mining,
  items on the ground, remains, ruins, crafting, shuttles and your own ship.
  Dropping isn't offered either, since the item would land in the main area.
- **`/give`, `/trade` and `/steal` follow the room too** (2026-12-20): only
  someone in the same area ([Ch. 13](#13-trade-gifting--theft)). A trade's
  question is asked where the command was typed.
- **So do `/accuse` and `/apprehend`** (2026-12-20, [Ch. 17](#17-law--policing)),
  **and giving a key with `/room key`** (2026-12-20; taking one back with
  `/room revoke` still works on anyone).
- **What doesn't follow the room:** the other commands (`/buy`, `/hunt` and the
  rest) still work from anywhere at the place, and `/room revoke` works on
  anyone, wherever they are. These still go to the place's
  channel:
  - arrivals and departures;
  - the law's announcements: a caught thief's and an apprehension. An
    accusation is the exception: it's announced where the two are, in the
    room's thread for a room, by `/accuse` or `/do`;
  - the pinned "who is here" list.
- **Typed in a room you can't be in:** a `/do`, `/i`, `/rp`, `/roleplay`,
  `/look`, `/give`, `/trade`, `/steal`, `/accuse` or `/apprehend` typed in a
  room's thread when you can't be in that room is turned down privately. That covers no key, a locked
  room, or another place. It isn't run in the main area instead.
- **Stepping in or out mid-action:** if you step in or out while a `/do`
  waits for your 👍, it does nothing, as when you move on. The same applies
  if you lose your key or the room locks. Someone who stepped in or out since
  is no longer there to give to, look at or steal from. A trade whose answer
  comes after either of you stepped in or out doesn't happen. A theft whose
  victim stepped away while you chose takes nothing.

---

## 19b. Character posts

Post as your character instead of yourself, Tupperbox-style. **On by default**
(opt-out since 2026-12-17). Any of three can turn it off:
- the bot's operator, with `CHARACTER_POSTS=false`. Message reading also needs
  Discord's Message Content intent switched on in the Developer Portal; without
  it the bot starts with character posts off and logs why;
- a GM, for the server (`/gm config character-posts enabled:false`);
- each player, from their `/character` sheet (**Posting as <name> ✓**: press to
  stop, press again to resume).

A new player starts with it on, and a player's choice is kept when they rejoin
or start over. While the bot can't read messages, the sheet keeps the switch
but says character posts aren't running yet. While posts reach them, the welcome after making a character
says so and how to stop. When this changed, worlds where no GM had ever set
the server switch had every player switched on once: nobody there could have
chosen.

- **What happens:** your message in a game location (or a room there) is
  reposted under your character's name and portrait, and your original is
  deleted. Attachments come along. A reply keeps a small first line saying whom
  it answers, with a link. Nobody is pinged by a reposted message.
- **Left as typed:** messages starting with `\`, `((` or `//` (speak as
  yourself); messages where your character isn't (you are elsewhere, or it isn't
  a game location); over 2,000 characters; stickers, polls, forwards and voice
  messages; attachments over 10 MB; anything with a server-blocked word; a
  character name Discord won't allow for a webhook (containing "discord" or
  "clyde", or "everyone"/"here"); a character name that would pass for
  someone else — the game's AI voices (The Curious, The Order, The Safety, or
  whatever a GM named them), the bot's own name if a GM gave it one, or
  another active character's name, in any case.
- **A new player starts with the switch on**; a rejoining player, or one who
  starts over, keeps the setting they had. A post can't show link previews if
  you can't embed links there yourself.
- **Your portrait shows publicly** on every post (it must be an https link;
  if it is a Discord attachment link that has expired, your own avatar is used).
  A GM can remove one with `/gm player clear-portrait`.
- **Right-click a post → Apps:** **Who posted this?** (anyone, privately),
  **Edit character post** (only you; the same checks as a new post) and
  **Delete character post** (you, or anyone who can manage messages).
- **Quicker (2026-12-17).** Discord's own Edit and Delete don't work on a
  repost (it is the webhook's message), so: **`/edit`** opens the same edit
  form for your latest post in the channel (or room) you're in; a post
  deleted while the bot was away is skipped, up to 3 back (if Discord can't be
  reached, it says so and points to the menu). **❌** on your own post deletes
  it; anyone else's ❌, a moderator's too, is just a reaction (moderators, and
  posts past 180 days, use the Delete menu). The `/character` sheet's posting
  note and `/help` say so. A slash command's public reply isn't a post: the
  menus, ❌ and 🚩 treat it as the bot's own message.
- **🚩** on a character post reports the player who wrote it, not the bot.
- **Kept:** which post is whose, for 180 days (not the text), and forgotten
  as soon as the post is deleted. After 180 days "Who posted this?" says it's
  no longer kept, a moderator can still delete the post, and 🚩 still reaches
  the mods (without a name).
- **Edits skip Discord's AutoMod** (it doesn't check messages a webhook
  edits); only the server's blocked words apply to them. A new post was
  already checked by AutoMod when it was typed.
- The bot needs **Manage Webhooks** and **Manage Messages** in game channels;
  without them messages stay as typed and the mod-feed is told once.

---

## 20. Quick reference

### Player commands

| Command | Effect |
|---|---|
| (Begin Orientation button) | Run the orientation wizard to create your character, or (asked first) start over from scratch |
| `/character [language]` | View your character sheet (with whom you know best); Edit name/bio/portrait; with character posts on, **Post as <name>**; `language:` your own narration language (or server default) |
| `/look who` | Look over another character in your place: whole profile, plus more the better you know them (§2) |
| (right-click a message → Apps) | **Who posted this?**, **Edit character post**, **Delete character post** |
| `/edit` | Edit your latest character post in this channel (2026-12-17) |
| `/profile` | Change species, origin and demeanor (picked from the server's lists; each saves at once) and, through the Edit Character form, name, pronouns, bio and portrait (2026-12-17) |
| `/register name species` | Fallback character creation (no bio/traits/nickname) |
| `/do text:<…>` | Say what your character does in your own words; the AI picks one game action (risky ones ask you first) and narrates it (when narration is on) |
| `/i text:<…>` | Another name for `/do` (2026-12-21): the same text, code, limits and per-player wait (an `/i` counts as a `/do`). It replaced `/me` (2026-12-19): Discord's own built-in `/me` (italic text, no bot) showed beside it, and players picked the wrong one |
| `/rp text:<…>`, `/roleplay text:<…>` | `/do` for roleplay only (2026-12-19): a game action is turned down, pointing to `/do`; shares `/do`'s limits and wait. `text` is optional on all four: none gives the guide |
| `/move` | Travel to a linked location; choose walk (free) or vehicle (fare) where allowed |
| `/map` | Your fog-of-war map (private reply) |
| `/weather` | Current weather where you stand |
| (**🚀 Book a seat**) | Book a seat (any time) from the starport's Departures board (press again to cancel or give it up) |
| `/charter` | Fly solo to another starport on your own ship (burns fuel) |
| `/cargo load\|unload\|view` | Move things between your pack and your ship's hold (at any starport); see the hold (anywhere) |
| `/inventory` `/drop [amount]` `/pickup [amount]` | Manage items / ground items |
| `/mine` `/gather` | Start a harvesting session |
| `/eat` `/drink` | Consume a food/drink item to change your mood |
| `/play rest\|socialize\|game` | Raise mood (on a cooldown) |
| `/play coinflip\|dice bet:<n>` | Gamble credits at an Orass gambling location |
| `/room create\|enter\|key\|revoke\|disband` | Private rooms (threads) in your location |
| `/craft` | Craft a recipe available here |
| `/balance` `/buy` `/sell` | Credits and shop trade |
| `/give` `/trade` `/steal` | Transfer, barter, or rob a co-located player |
| `/hunt` `/pillage` | Fight a monster / raid a ruin |
| `/loot [amount]` | Loot a corpse at your location |
| `/wanted` `/accuse` `/apprehend` `/payfine` | Law: inspect, flag, take down, settle |
| `/help` `/ping` | Help (an embed; with character posts on, how to edit or delete one) / liveness |

### GM commands (all require the configured GM role)

| Group | Subcommands |
|---|---|
| `/gm world` | `add-planet`, `remove-planet`, `list` |
| `/gm config` | `spawn`, `respawn`, `error-channel`, `gm-role`, `orientation-channel`, `ai-name`, `bot-name`, `mud-ai-name`, `mod-feed-channel`, `narration`, `character-posts`, `wanted-role`, `wanted-duration`, `wanted-fine`, `restitution-pct` |
| `/gm traits` | `set` (pronouns/origin/demeanor option lists), `list` |
| `/gm economy` | `gambling-add`, `gambling-remove`, `gambling-list`, `house-edge`, `drip` |
| `/gm link` | `add` (endpoints, allow-vehicle, walk/vehicle seconds, fare), `remove`, `list` |
| `/gm species` | `add`, `remove` |
| `/gm travel` | `seconds` (default walk time for edges without an explicit walk time) |
| `/gm player` | `move`, `release`, `restore`, `backup`, `kill`, `grant`, `set-wanted`, `clear-wanted`, `clear-portrait`, `ai-block` |
| `/ai` (own command) | `status`, `audit [player] [count]`, `blocklist add\|remove\|list`, `resume`, `lore set\|show\|clear\|template`, `voice set\|show\|clear`, `style [creativity] [language]` — content safety, world lore, narrator voice and style |
| `/gm condition` | `add` (name and emoji up to 100 characters each, 2026-12-30), `remove` |
| `/gm biome` | `add`, `remove`, `condition`, `transition` |
| `/gm weather` | `terraform`, `terraform-planet`, `set`, `climate` (a planet's default biome, for locations added later), `interval`, `announce-ttl`, `seed-defaults` |
| `/gm map` | `detail-threshold` |
| `/gm starport` | `add`, `remove`, `list`, `cost`, `depart` |
| `/gm prison` | `planet`, `cell-add`, `cell-remove`, `list` |
| `/gm item` | `define` (`weight` in kg; a redefine keeps all that's left out), `remove`, `list`, `give`, `take`, `carry-limit` (`base`, `per-energy`), `consumable` (set food/drink mood effect) |
| `/gm resource` | `set`, `remove`, `list` |
| `/gm node` | `set` |
| `/gm recipe` | `set`, `add-input`, `add-output`, `remove`, `list` |
| `/gm shop` | `set`, `remove`, `list`, `markup`, `payout` |
| `/gm steal` | `chance`, `cooldown` |
| `/gm ship` | `spec` (`hold` in kg), `list` |
| `/gm charter` | `fuel-item` |
| `/gm encounter` | `set`, `loot`, `remove`, `list` |
| `/gm spawn` | `set` |

> The exact command-surface layout (e.g. several admin actions grouped under
> `/gm player` and config keys under `/gm config`) reflects Discord's 25-option
> limit per command. See the code-mechanics doc for the authoritative builder.

### Configurable defaults

| Setting | Default | Notes |
|---|---|---|
| Default walk time (edge) | 60 s | per-edge `walk` time wins; a 0 s edge is instant |
| Default vehicle time (edge) | 10 s | per-edge `vehicle-seconds` wins |
| Default vehicle fare (edge) | 25 cr | per-edge `fare` wins; walk is always free |
| Starter balance | 1000 cr | granted at registration; re-registration resets to this |
| Weather travel-delay unit | 30 s | flat delay = unit × (worst multiplier − 1) |
| Weather change interval | 900 s | |
| Weather announcement TTL | 600 s | |
| Map detail threshold | 0.5 | discovery_modifier ≥ this ⇒ full detail |
| Transit / mining tick | 15 s | background processing cadence |
| Wanted-role sweep | 60 s | strips expired roles |
| Item weight | 1 kg | per item, 0–100,000 to 0.01; ships and credits weigh nothing |
| Carry limit | 200 kg + 2 kg per Energy | 300 kg at Energy 50 |
| Ship's hold | 10,000 kg | per ship type |
| Steal success chance | 0.5 | |
| Steal cooldown | 300 s | per thief |
| Play cooldown | 300 s | between `/play` actions |
| Gambling house edge | 0.05 | applied to payouts; EV = −edge × bet |
| Engagement drip | 5 / 50 / 3600 s | per action / cap per window / window length |
| Mood factor range | 0.85–1.15 | from (Happiness+Energy); 1.0 at 50/50 |
| Shop buy markup / sell payout | 1.0 / 0.5 | × item value |
| Wanted duration | 3,600,000 ms (1 h) | |
| Wanted fine | 100 credits | |
| Wanted restitution | 50 % | victim's share of a fine |
| Accuse cooldown | 300,000 ms (5 min) | per accuser (fixed in code) |

Weather/condition modifiers (combat, loot, discovery) default to **1.0** and
`blocks_travel` to **off**; GMs set them per condition.
