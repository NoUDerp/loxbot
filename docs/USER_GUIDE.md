<!--
  MAINTAINERS: this guide describes what the bot does on `master` for players
  and GMs. Any change that alters something a player or GM can see — a command,
  option, button, menu, limit, default, message or rule — updates this file in
  the same branch. Checklist and details: "Keeping the user guide current" in
  CLAUDE.md. `src/userGuide.test.ts` fails if a command or message menu is
  missing from this guide. Update the "Last updated" line below when you edit.
-->

# loxbot User Guide

loxbot runs a Discord server as a living science-fiction world, **Stellarmeshed**.
You play one character. Each place in the world is a channel, and you see only
the place where your character is standing right now.

> **Last updated:** 2027-01-02. If something here doesn't match what the bot
> does, the bot wins. Please tell a GM so the guide can be fixed.

**Contents**

- [Getting started](#getting-started)
- [Playing](#playing)
- [The narrator (AI)](#the-narrator-ai)
- [Character posts](#character-posts)
- [Safety, reports and privacy](#safety-reports-and-privacy)
- [Player command reference](#player-command-reference)
- [For GMs](#for-gms)

---

## Getting started

**1. Create your character.** Press **Begin Orientation** in the
**#orientation** channel. The button stays there, and the bot also welcomes
each new member with one.
The steps are private, so only you see them:
- agree to the rules;
- confirm your age;
- pick a species and your traits (pronouns, origin, demeanor). Pronouns are
  optional: the list is a quick pick, and the next step has a box where you
  can type any pronouns you like, or leave it empty for none;
- give a name (up to 32 characters; not a link, web address, invite,
  Discord mention or @everyone), your pronouns, a bio and a portrait image
  link.

The bio and portrait are optional, and both can be shown publicly. Your server
nickname becomes your character's name, and you start with **1,000 credits**.
On some servers you start in a prison cell. The last reply links the channel
you start in: click it to go there.

**2. Check your sheet.** `/character` shows your portrait, traits, bio, mood,
credits and location. **Edit Character** changes your name (the same rules
as when you register), pronouns, bio or portrait. `/profile` changes those and your species, origin and demeanor.
You get one character per server.

**3. Look around.** Of the world's place channels, you see only the one you're in.
- The pinned **roster** lists who is here.
- The pinned **weather** card shows the conditions.
- `/map` shows the places you've discovered (only you see it).

**4. Move.** `/move` lists the places you can reach from here. Pick one, then
choose to walk (free) or take a vehicle (faster, costs a fare) where vehicles
run. The new place's channel appears when you arrive, and the old one
disappears.

**5. Do things.** Every action has a slash command: `/inventory`, `/mine`,
`/hunt`, `/buy`, and so on. If the server has AI narration on, you can also
describe an action in your own words with `/do` (or `/i`, which is the
same: `/i run around in circles`), for example
`/do text: head over to the refinery`. `/do` with nothing after it shows a
short guide and what you can do where you are. `/rp` (or `/roleplay`) is for
roleplay alone: it never does a game action.

**6. Answer the bot.** When the bot asks you something, the question mentions
you, with the choices on a card under it. Answer with a reaction:
👍/👎, or a number like 1️⃣ 2️⃣ 3️⃣. Questions about your own belongings come
as a private dropdown instead. Unanswered questions expire after about a minute.

**7. You speak as your character.** On most servers, your messages in game
channels are reposted under your character's name and portrait. Start a
message with `\` to speak as yourself, or turn it off on your `/character`
sheet. The welcome says when this applies to you.

> The bot never sends direct messages. Anything private appears as a reply only
> you can see ("Only you can see this").

---

## Playing

### Your character
- `/character` shows your sheet. **Edit Character** changes your name,
  pronouns, bio and portrait at any time; it is still the same character.
- `/profile` changes your whole profile: pick your species, origin and
  demeanor again from the server's lists (each saves at once), and its button
  opens the same form for your name, pronouns, bio and portrait. Only you see
  it, and the menus close after 10 minutes. Asking `/do` to change your
  profile ("change my bio") opens these same menus and button on its reply; a
  change in the story ("dye my hair") is roleplay and is narrated.
- **Pronouns are yours to write.** In **Edit Character**, type any pronouns
  (they/them, she/her, xe/xem, "no pronouns, use my name"…), up to 30
  characters of letters, spaces and / , - ' . (no links; join pronouns with
  /, not a hyphen) — or leave the box empty for none. They show on your sheet at once. Plain pronouns (she/her,
  they/them, xe/xem, fae/faer, "any but he"…) and the orientation list's are
  given to the narrator straight away; anything else you write is
  safety-checked like a bio first (the **Narrator** line on your sheet says
  when). The narrator is told to use your pronouns, whatever they are, and
  often uses just your name; with none set, your name or they/them. It is
  told never to call your character he or she unless your pronouns say so,
  and an English narration that uses he or she when nobody in the scene has
  those pronouns is replaced by the plain line. It can still slip: "they"
  for xe/xem, or he/she when someone else in the scene has them.
- `/character language:` picks the language AI narration about you is written
  in: start typing and choose, or pick **Server default** to follow the
  server. Your sheet says which language is in use.
- **Mood:** four bars, each 0–100 and starting at 50: Happiness, Energy,
  Comfort and Sociability. They change only when you do something, never with
  time passing.
  - High Happiness and Energy make you a little better at hunting and gathering.
  - Low Happiness and Energy make you a little worse.
- **Leaving the server retires your character.** If you come back and register
  again, your money resets to 1,000 credits, but you keep the items you
  carried.
- **Starting over from scratch:** press **Begin Orientation** again. You're
  asked first, and nothing happens unless you choose **Start over** and then
  finish the new character's form. Then your old character is deleted for
  good: money, items, places found, rooms and profile. Posts already made
  stay. The new one starts with 1,000 credits.
  - You can't start over while travelling, aboard a shuttle in flight, held in a
    cell or wanted. Starting over gives up a booked shuttle seat.
- `/register name:<name> species:<species>` is a bare-bones fallback for
  creating a character, with no bio or traits. Use orientation if you can.

### Looking at others and getting to know them

- `/look who:<character>` shows another character in your place (in a private
  room, someone in the same room): their
  portrait, species, pronouns, origin, demeanor and bio. Only you see it. A bio
  or pronouns the safety check refused stay hidden. `/do look Vael over` does
  the same, but others see you do it (see `/do` below).
- **How well you know them** decides what else you notice. It's separate for
  each character: you start as strangers (0), and it goes up to 100. The look
  card shows it, and `/character` lists the characters you know best.
  - At 15 (Acquaintance), you notice how they seem ("Vael looks worn out").
  - At 35 (Familiar), a hint of their wealth.
  - At 55 (Well known), up to three pieces of gear they carry.
  - At 75 (Known inside out), more about how they seem.
- **It grows from talking, exchanging things and looking:**
  - **Talking:** each line you write in character, or `/do` of yours that's
    posted, adds 1 to how well *you* know each character in the same place
    (in a private room, the same room), whether or not they say anything: up
    to 10 a day for each of them. It's one way: someone who only watches
    learns nothing from your talk. Lines starting `\`, `((` or `//` don't
    count.
  - **Exchanging things:** a gift of credits or of an item, or a trade, brings
    you both closer by what it's worth: 1 for every 50 credits, at least 1 and
    at most 12 each time. Between the two of you that's up to 12 in any hour
    and 20 a day, whichever of you gives; past that, gifts and trades still
    happen but bring you no closer. An item counts at the value a GM gave it; a trade counts what
    went both ways.
  - **Looking:** your first `/look` at them each day: up to +4, less the
    better you know them. Only you learn from it.
  - So it takes days of play to know someone well. Talking every day, with a
    look: about two days to reach 15, six to reach 75. Generous gifts and
    trades can halve that.
  - Plain messages count only if the bot can read messages (the host's
    setting that character posts need). Otherwise, posted `/do` lines, gives,
    trades and looks count.
- **Being noticed.** If the character you look at knows you better than you
  know them, they notice. Two strangers never do. A card in the channel says
  "👁️ Vael notices Kestrel watching", and you're told too. There's at most one card
  an hour for the same two characters, and one every 10 minutes for the same
  looker. `/look` is the discreet way: a `/do` look is seen (at most once
  every 10 minutes for the same character; see `/do` below), and its line
  takes the place of this card.
- Starting over, or leaving the server, makes your character a stranger to
  everyone, and everyone a stranger to it.

### Moving around
- `/move` goes only to places a GM has linked to where you stand. Walking is
  free. A vehicle is faster but costs a fare, and only some routes have one.
- Longer trips take real time. While travelling you are in no channel, and you
  can't `/move` again until you arrive.
- You act where your character is: an action typed in another place's channel
  is turned down, privately (see *For GMs*, who can see every place).
- When you leave and arrive, the bot posts a notice in each place, so others
  see you come and go.
- **Weather** can slow a trip. A blizzard blocks travel completely.
- `/weather` shows the weather where you are.
- `/map` is your own fog-of-war map:
  - arriving somewhere reveals that place and its neighbours;
  - in bad visibility, places read "conditions unknown".

### Starports, shuttles and ships
- Some places are **starports**. A shuttle leaves on a schedule for another
  starport.
- Each starport has a pinned **Departures** board: where the next shuttle
  goes, when boarding opens and when it leaves. It updates itself; nothing new
  is posted when a shuttle boards.
- **To board,** press **🚀 Book a seat** on the board, any time. While a
  shuttle is boarding you get a seat on it; otherwise you're booked on the next
  one, and your seat is kept for you when it starts boarding. Be at the
  starport when it leaves. **To cancel,** press it again (while it boards,
  that gives up the seat you booked). Only you see the reply.
- A booked seat only flies where it said. If a GM changes the starports and the
  next shuttle goes somewhere else, your booking is dropped, so book again.
- You hold one seat at a time: booking at another starport gives up the old
  one.
- Shuttles are free. You can't board while you are **wanted** or imprisoned.
- `/charter` flies your own ship from a starport to any other starport when you
  like. It burns fuel, from that ship's hold first and then from your pack.
  Wanted characters may charter; imprisoned characters may not.
- **Your ship's hold:** each ship carries up to 10,000 kg of its own, unless a
  GM set another size.
  - `/cargo load` moves things from your pack into your ship, and
    `/cargo unload` moves them back. You're asked what, with **Everything**
    first, and how many. `item:` and `amount:` answer that in advance. With
    more than one ship, you're asked which.
  - **Everything** moves as much as fits. The rest stays where it was, and
    you're told what.
  - You can do this at any starport, with the ship in your pack, unless you're
    travelling or imprisoned. Being wanted doesn't matter.
  - `/cargo view` shows what's in your ships, from anywhere.
  - The cargo goes where the ship goes. If you give, trade or drop the ship, or
    it's stolen or left on your corpse, whoever has it next has the cargo.
  - A recipe can't use up a ship until its hold is empty, and a ship can't go
    inside a ship.

### Items, gathering and crafting
- **Your belongings:** `/inventory` lists what you carry, what it weighs and
  how much you can carry ("212 of 300 kg"). Only you see that.
- **How much you can carry:** 200 kg, plus 2 kg for each point of your Energy.
  That's 300 kg for a new character. GMs can change both numbers.
  - An item weighs 1 kg unless a GM set another weight. Ships and credits weigh
    nothing.
  - You can't take something that puts you over your limit. Buying and
    crafting are then refused and cost you nothing. A gift is refused too, and
    the giver is told only that you can't carry it. A trade fails if either of
    you couldn't carry what they'd get.
  - If your Energy drops and you're now over the limit, you keep everything.
    You just can't take more until you're under it. You can still swap
    something for a lighter thing.
- **Dropping and picking up:** `/drop` puts an item on the ground here, and
  anyone can take it. `/pickup` takes an item from the ground. For more than
  one, you're asked how many, or say so with `amount:`. If you pick up all
  there is and not all fits, you take what you can carry.
- **Mining and gathering:** `/mine` and `/gather` start a timed session that
  pays out when it ends.
  - Run the command again to see how long is left.
  - Moving, boarding a shuttle or flying your own ship ends the session early,
    and you keep what you have gathered so far. If you're refused (you can't pay for the ride, say),
    the session goes on.
  - Bad weather shrinks the haul.
  - You keep what you can carry. The rest is left on the ground where you
    were, for anyone to pick up. You're told how many, except when a shuttle, a
    GM moving you or your death ended the session. With a full pack, you're told
    before you start.
- **Crafting:** `/craft` lists the recipes you can make here and what each one
  needs.

### Money, shops and trade
- **Your money:** `/balance` shows your credits.
- **Shops:** `/buy` and `/sell` trade one item at a time with the shop here.
  Shops buy for less than they sell.
- **Earning:** you earn a few credits automatically for visiting somewhere new
  and for finishing a mining or hunting session. This is capped per hour, and
  chatting never earns anything.
- **Giving:** `/give to:@player` hands an item to someone here with you. In a
  private room, that means someone in the same room (see *Being in a room*).
  Others see it: a line is narrated where you are, such as "Kestrel gives a
  Ration Bar to Vael", and the one you give to is pinged with it.
- **Giving credits:** `/give to:@player credits:20` gives them 20 of your
  credits. You're asked 👍/👎 first, privately, with the amount and what you
  have; you can't give more than you have, and through `/do` too that's said
  before any question. Then it's narrated where you are, pinging them:
  "Kestrel hands some credits to Vael." The amount is never posted or told to
  the narrator (through `/do`, what you type, amount included, is read by the
  AI that works out what you meant, like any `/do`); they see it with
  `/balance`. A gift doesn't count as earning.
  Through `/do`: "give Vael 20 credits"; with no amount named, you're asked to
  say one.
- **Trading:** `/trade with:@player` offers a swap. They accept with 👍 or
  refuse with 👎.

### Hunting, ruins and death
- `/hunt` fights a creature here and `/pillage` raids a ruin. Each can win you
  loot, or lose. A loss can kill you. Loot that's too heavy for you is left on
  the ground, and you're told what.
- **If you die,** everything you carry stays on your corpse where you fell, and
  you wake up empty-handed at the respawn point. If you were mining or
  gathering, that ends, and what you had gathered stays with the corpse too
  (what you couldn't have carried lies beside it).
- `/loot` takes items from any corpse here: yours, if you get back first, or
  anyone else's. You're asked how many, as with `/pickup`, or say `amount:`.

### Food, drink and play
- `/eat item:<item>` and `/drink item:<item>` consume one of the item, which
  changes your mood.
- `/play rest`, `/play socialize` and `/play game` lift your mood. Each has a
  short cooldown.
- **Gambling** works only at places a GM has set up for it:
  `/play coinflip bet:<n>` or `/play dice bet:<n>`. The house keeps a small edge.

### Law and crime
- `/steal from:@player` tries to rob someone here.
  - **If it works,** you privately pick one of their items. One that's too heavy
    for you stays with them, and the attempt still counts.
  - **If it fails,** you're caught in public and become **wanted**.
- `/accuse player:@player` marks someone here as wanted. You can accuse once
  every 5 minutes.
- **While wanted** (about an hour by default), shops won't serve you and you
  can't board shuttles.
- `/apprehend player:@player` takes down a wanted character here. They die and
  respawn, and their wanted status is cleared.
- `/payfine` clears your own wanted status if you can afford the fine. Part of
  the fine goes to your victim.
- `/wanted` lists who is wanted. Add a player to check one person.

### Private rooms
- **Making a room:** `/room create name:<name>` opens a private thread in your
  current place. A name can be up to 100 characters. You get one room per place.
- **Keys:** `/room key user:@player` lets someone in, and `/room revoke
  user:@player` takes their key back. You can give a key only to someone here
  with you, so give keys from the place's channel: everyone inside your room
  already has one. You can take a key back from anyone, wherever they are.
- **Entering:** `/room enter` joins a room here that you own or have a key to.
  You must be in the room's place.
- **Being in a room:** a room is a place of its own inside its place.
  - **Going in and out:** you're in it once you enter it, or once you use a
    command or post in character in its thread. Doing so in the place's
    channel takes you back out, and so does moving on. (Posts count only on
    servers where the bot reads messages for character posts; commands
    always count.) `/do step out of the
    room` takes you out too, privately. After that, use commands in the place's
    channel: one in the room's thread takes you back in. If your key is taken
    back, or the room locks while its owner is away, you're out until you
    enter again.
  - **Who you see:** in a room, `/do`, `/i`, `/rp`, `/roleplay` and `/look`
    see only the people in that room. People outside don't see you there, and
    the narrator's lines go to the room's thread.
  - **What works there:** the same planet and place, but indoors. Through
    `/do` you can still eat and drink, give, trade, check your things, look
    around, look someone over, roleplay, use your room and pay a fine. The
    place's shop, gambling, hunting, mining and gathering don't work from a
    room. Nor do items on the ground, remains, ruins, crafting, shuttles and
    your own ship, and you can't drop things there. Step out first.
  - **Giving, trading and stealing:** `/give`, `/trade` and `/steal` reach only
    people in the same room, or, out in the main area, only people out there
    too. Otherwise you're told "They aren't here with you." A trade's question
    is asked where you typed the command. It fails if either of you steps in
    or out before it's answered.
  - **Accusing and apprehending:** `/accuse` and `/apprehend` follow the room
    the same way. Otherwise you're told "They are not here." An accusation
    made in a room, by `/accuse` or `/do`, is announced in the room's thread.
    An apprehension is announced in the place's channel.
  - **Other commands:** `/buy`, `/hunt` and the rest still work from anywhere
    at the place, and `/room revoke` works on anyone, wherever they are. Arrivals, departures and the law's other announcements, including
    a caught thief's, still post in the place's channel.
  - **A room you can't be in:** a `/do`, `/i`, `/rp`, `/roleplay`, `/look`,
    `/give`, `/trade`, `/steal`, `/accuse`, `/apprehend` or `/room key` typed
    in a room's thread while you can't be in it is turned down privately. For
    example, its owner is away and it's locked, or your key was taken back.
- **Leaving the place:**
  - When you, the owner, leave, nobody new can enter until you return.
  - A guest who leaves the place is removed from the room. Their key still
    works when they come back.
- **Closing a room:** `/room disband` closes your room.

---

## The narrator (AI)

The world is run by three AIs:
- **The Curious** is the bot's public voice;
- **The Safety** audits the others and runs the private mod-feed;
- **The Order** keeps the law.

A GM may rename The Curious and The Order, and may give the bot its own name
in the member list (such as "Roleplay") while the narrator keeps its name in
the story.

**Narration.** On servers with AI narration turned on, The Curious describes
arrivals, departures, weather changes and hunt results in a line of prose. The
game still decides everything. The narrator only describes what already
happened, and if it can't write a safe line, a plain line from the game is
posted instead. It narrates from outside the scene and doesn't speak as itself: no
"I" or "we" of its own (a character may say them in quoted speech). It
describes where you are rather than naming it, since you already know where
you are. A place you set off for is still named.

In game channels, narration (arrivals, departures, weather, shuttles and
`/do` lines) appears as a **card**, so it's easy to tell apart from players'
messages: a coloured bar down the left and the line inside (no name on top:
the bot's name is already on the post). Hunt results are private, so they aren't cards. Seeing someone look
around or check their things, and being noticed looking, are cards too (since
2026-12-29), and so is a failed trade ("The trade between Kestrel and Vael fell
through."; why it failed is told only to the one who offered). A question the bot asks you in
the channel is text, with its choices on a card under it. If you've switched off "embeds and link previews" in your Discord
settings, you won't see the cards: you'll still read a question, but not its
numbered choices.

**Each server's narrator.** The GMs may give the narrator its own voice, such
as gruff, poetic or wry, and choose how much description it adds.

**Story memory.** So that the story carries on, however long you're away, the
narrator remembers each place with no time limit:
- **Recent lines:** up to 12 of the place's latest lines, however old: its
  own narration, and players' posts reposted as their characters (only from
  players with **Post as character** on).
- **Story notes:** every few lines, the narrator sums up what has happened in
  the place in a few points, such as a creature that hid in someone's phone.
  A private room has its own, used only in that room.
- **World events:** one line per place about something notable, which
  narrators elsewhere, private rooms included, may hear of as rumours. Nothing
  from a private room is ever shared this way.
- **Who is here:** the narrator is told who is really present, so someone who
  left doesn't take part.

It is asked not to repeat their openings, images or descriptions of how
someone looks; a line that does gets one rewrite. All of it is context only:
nothing in it happens again, and nobody gets, pays or finds anything because
of it. What anyone has comes only from the game. The AI that reads your `/do`
is given the place's notes and last few lines too, so carrying on a scene
("make the creature in my phone dance") is read as roleplay. A post is safety
checked before the narrator first sees it, and one that fails is left out. A
line stops being used once its message is deleted or 🚩 reported; editing a
post updates it (notes already written keep what they said until the next
update or a GM edit). A 🚩 on a line already in a place's notes clears them,
and they are rebuilt from the lines left.

**Narration language.** Narration is in the server's language: English unless
the GMs chose another. You can pick your own with `/character language`; it
applies to narration about you (your arrivals, departures, hunts and `/do`s).
The language is chosen, never guessed from what you type. Now and then a line
may still come out in English. The narrator is asked to keep names and the game's words for items, creatures and
places in English, though it sometimes translates a place's name; the game's
own lines and messages stay English. In a language with another alphabet you may get the
plain English line instead. Russian and Persian aren't supported yet.

**`/do` — act in your own words.** For example: `/do text: drink my water`. You
can type up to 500 characters, in any language. `/i` is another name for
`/do`: it does exactly the same, with the same limits (`/i sharpen a knife by
the fire`). It used to be `/me`, but Discord has its own `/me`, which only
posts your text in italics. The narrator works from the
AI's short reading of what you do and how, about 30 words, so not every
detail of a long `/do` makes it into the line.
- **What it can do:** the AI picks **one** game action and the game runs it
  exactly as the slash command would. The actions are move, pick up, drop, eat
  or drink, hunt, gather, mine, look around, look someone over, buy, sell,
  give items or credits, gamble, steal, trade, accuse, apprehend, book or cancel a shuttle
  seat, loot remains, craft, pillage a ruin, pay your fine, fly your own ship,
  load or unload it,
  your private room (including stepping out of it), checking your things
  (below), opening your profile
  editor, or plain roleplay
  such as a gesture, a line or a mood. The Curious then narrates the result in
  the channel. Plain roleplay gets no private reply, as the narration says it
  all; you're only told if it couldn't be posted.
- **Shuttles:** at a starport, "book a seat on the shuttle" books the same
  seat as the board's button, and only you see the reply. Asking again won't
  cancel it; say "cancel my seat" for that. If the next shuttle flies
  somewhere else, nothing is booked and you're told where it goes. Elsewhere,
  asking to go to a place you know on another planet tells you to take a
  shuttle, and from which starport if you know one.
- **Checking your things:** "what am I carrying?", "how many credits do I
  have?", "show my map", "what's the weather?" or "who's wanted?" gives the
  same answer as `/inventory`, `/balance`, `/map`, `/weather` or `/wanted`. If
  you have a ship, "what's in my hold?" answers as `/cargo view` does.
  Only you see the answer; others see only that you looked (below).
- **Looting, crafting and pillaging:** "search Doran's body" takes something
  from remains here, as `/loot` does. If you don't name an item, you pick one
  from a private list, then how many. "Craft a lamp kit" asks 👍/👎 first,
  showing what it uses and makes. "Raid the old vault" runs straight away, as
  `/pillage` does, and it can kill you. All three are narrated in the
  channel; a loot names whose remains they were.
- **Your fine, your ship, your room:** these work like their commands, and
  the replies are private. "Pay my fine" works like `/payfine`. At a
  starport, "fly my ship to Landing Port 36" works like `/charter`. If you have more
  than one ship, you pick which; either way you're told the fuel and flight
  time first. "Take the shuttle" still books a shuttle seat. For rooms: "make a room called The
  Den" (the name must be in your own words, and you're shown it to confirm),
  "go into the Back Office", "give Vael a key to my room", "take back Doran's
  key" and "disband my room".
- **Your ship's hold:** at a starport with your ship, "load my ore onto the
  ship", "stow everything" or "take 10 fuel out of the hold" works like `/cargo`.
  Say no number and all of it is moved. It's narrated: others read what one item
  was and how many, or just "their whole pack" or "all the cargo", never the
  list. Only you're told what didn't fit. Away from a starport you're told you
  need to be at one.
- **Your profile:** "change my bio" or "set my pronouns" opens the `/profile`
  menus and button on the reply. `/do` never changes your sheet itself.
- **Looking someone over:** "look Vael over" or "inspect Vael" works like
  `/look`. Only you see their card, and if they notice, you're told. A look
  meant to be felt, like a glare or a nod, is roleplay and is narrated.
- **Others see you look.** Looking around, looking someone over
  and checking your things post a card with one bold line, written by the
  game with no AI: "👀 Kestrel looks around", "👁️ Kestrel looks Vael over",
  "🎒 Kestrel rummages through a pack", "💳 Kestrel checks a credit chit",
  "🗺️ Kestrel studies a map", "🌤️ Kestrel glances at the sky", "📜 Kestrel
  scans the wanted notices" or "📦 Kestrel looks over a cargo manifest". What you saw stays private. There's at most one such
  line every 10 minutes for the same act in the same place (for a look at
  someone, the same character; a private room counts as its own place, and
  its line goes to the room's thread); within that, it works as before,
  privately.
  These lines aren't narration: the narrator doesn't see them, and they don't
  count as talking.
- **Nothing that matches:** if `/do` can't match what you asked to anything
  here, it says "That isn't something you can do here." and lists the kinds
  of thing you can do here, for example "move to another place, buy, sell, …
  or roleplay anything else".
- **A guide:** `/do` or `/i` with no text, only punctuation, or just "help"
  shows where you are (as looking around does) and a short guide: what the
  commands do, the limits, and what you can do here. Only you see it. It uses
  no AI, posts nothing and doesn't start the pause.
- **Your words stay private.** What you typed is never posted. Questions such
  as "which item?" or "pay the fare?" come to you privately.
- **One action at a time:** "walk to the market and buy bread" does only the
  walk.
- **Only people here with you.** Giving, trading, stealing, accusing,
  arresting, looking someone over or giving a room key through `/do` works
  only on someone in the same spot as you. Name only someone who isn't, and
  you're told "They aren't here with you." Nothing happens. Talking about
  them is still roleplay.
- **Limits:** one `/do` at a time, then a 15-second pause (an `/i`, `/rp` or
  `/roleplay` counts as a `/do`). If you're too
  quick, or your last `/do` is still going, the reply has a **Try again**
  button. Press it, even before the pause is over, and your same words are
  sent once the pause ends. If it's still too soon, you get the button
  again. It lasts 2 minutes.
- **A new `/do` replaces a question left open.** If your last `/do` is only
  waiting for your answer (a 👍/👎 or a list), or for someone to answer your
  trade offer, a new `/do` after the 15-second pause stops it. It ends as if
  you hadn't answered: a trade offer is withdrawn, and its reply says
  "Stopped: you started another action." One that's still working things
  out stays "still under way". If you've used up your free-form actions for
  now, the new one is refused and the old question stays open.
- **Risky actions ask you first.** Before buying, selling, giving, gambling,
  stealing, trading, accusing or apprehending, you get a private 👍/👎 that says
  exactly what will happen: the price, the odds, the fine, or that apprehending
  kills the other character. So do crafting, paying a fine, flying your ship,
  creating or disbanding a room (disbanding deletes its thread) and giving
  someone a key. Nothing happens unless you press 👍 within a
  minute. Talking about one ("I joke that Doran should be arrested") is just
  roleplay.
- **What changed, at a glance.** When an action changes something in the
  game, its post starts with a bold line saying what, so you don't have to
  read the story to know:
  - items and money: "🎁 Kestrel → Vael · 2× Ration Bar", "🛒 Kestrel buys 2×
    Ration Bar · 12 credits", "🎲 Kestrel bets 10 credits on a dice roll ·
    rolls 6 · wins 47 credits", "🛠️ Kestrel crafts 1× Lamp Kit · uses 2×
    Ferrite Ore";
  - harvests, fights and raids: "⛏️ Kestrel starts mining Ferrite Ore", "⚔️
    Kestrel defeats a Rock Mite · 🎒 2× Mite Carapace", "🩸 Kestrel loses to a
    Rock Mite · escapes alive";
  - travel: "🧭 Kestrel → Abrogate Mine" (🚀 for your ship), "📍 Kestrel
    arrives";
  - the shuttle: "🚀 Shuttle → Landing Port 36 · 2 aboard" as it leaves,
    "🛬 Shuttle from Main Port · Kes, Vael" as it lands;
  - a harvest ending: "⛏️ Kestrel finishes mining · 3× Ferrite Ore";
  - deaths and the law: "💀 Kestrel is slain by a Rock Mite · their remains
    stay here" (in a ruin, "slain at the …"), "🚨 Kes is caught robbing Vael ·
    Kes is now wanted", "⚖️ Kes accuses Vael · Vael is now wanted", "⚖️ Kes
    apprehends Vael · their remains stay here";
  - a trade: "🔄 Kes ⇄ Vael · 2× Ore for 1× Lamp";
  - the weather: "🌧️ Weather → Rain".

  A harvest's end and a death ping that player; a caught theft and an
  accusation ping both people; an arrest pings the one who made it.

  The story is below. When there's none (the narration failed a check, or
  narration is off), a plain sentence is there instead: "*Kestrel hands some
  credits to Vael.*" `/give` has the bold line too, and so
  do `/hunt` and `/pillage` on the private reply only you see; with no story,
  those two just tell you the result. Roleplay, looks and checks change
  nothing, so they have none. The bold line says "some credits" for credits
  you give, never how much, and never mentions your mood, a fare or a fine.
  If you can't pay for a ride, only you are told why: the public line just
  says you couldn't set off.
- **What others see.** Buying, selling, giving items, gambling and trades are
  narrated in the channel, credits included. Giving credits is narrated
  without the amount. The one you give to, items or credits, is pinged with
  the line. Saying *how* you do something can't add money: if the narration
  of another action mentions credits, even ones your *how* brought up, a
  plain sentence is posted instead. Plain roleplay ("I count my credits") may
  still mention them. `/sell` and `/play` answer only you (`/buy` shows its
  list in the channel, but the purchase itself stays private). A successful theft is never posted: you pick
  what to take from a private list. Getting caught, an accusation and an
  apprehension are announced, as with the commands.
- **Trades** ask the other player in the channel, with a ping, and they have
  2 minutes to press 👍. What you ask for can be any item in the game except a
  unique one; whether they have it is only checked when they accept.
- **Who you mean.** Two characters with the same name are told apart as
  "Vael (1)" and "Vael (2)"; the question shows the player too.
- **Flirting:** light flirting between adults is fine, such as a compliment, a
  wink, a dance or a quick kiss. Anything sexual is refused, and so is any
  romance involving a character under 18.

**`/rp` — roleplay only.** `/rp` (or `/roleplay`, the same) is `/do` for
roleplay alone. "`/rp text: leans on the rail and hums`" is narrated in the
channel like any `/do` roleplay, and nothing changes in the game. If what you
wrote reads as a game action (moving, buying, looking around, checking your
things, opening your profile…), nothing happens and you're told privately
which action it read, so you can use `/do` or `/i` instead. Something that
can't happen at all says "That isn't something you can roleplay here." `/rp`
with no text shows a short guide. It has `/do`'s limits, the same pause and
the same rules on what may be narrated.

**Your profile.** The narrator knows a little about the characters it
describes: pronouns, species, background, demeanor and the start of the bio
(about 600 characters).
- It uses this for looks, manner and pronouns only. A bio never changes what
  happens in the game.
- **No pronouns set?** The narrator is told to use your character's name, or
  they/them, and to say "he" or "she" only for a character whose pronouns
  (or, with none picked, bio) say so. If a narration slips, the plain line
  is posted instead. When your `/do` says "he" or "she" about someone, the
  narrator uses their name or has your character say your words aloud, in
  quotation marks. In a `/do`, a "how" that slips is left out; and if a
  roleplay line's plain version would say "he" or "she", it is never posted:
  you see the narration, or nothing (you still get your private reply).
- **What the check can't do.** It can't tell who a word means: if another
  character in the action (one you name, or the one you give to, trade with
  or accuse) has she/her, a "she" is let through, and only the narrator's
  instructions stop it from meaning you. It reads English: a narration in
  another language is checked only if it came out in English anyway.
  Set your pronouns in orientation or, any time, in **Edit Character**.
- Your bio is safety-checked before the narrator uses it. The **Narrator**
  line on your `/character` sheet says whether it is in use.
- Your bio can't contain lines that look like the narrator's own instructions,
  such as "Event line:" or "Required strings:".

**Narration limits.** Each server has a daily limit on AI calls, and each
player's actions are narrated at most about 20 times an hour. Past a limit,
lines are simply posted plain. A narration that leaves out a name it must keep,
runs too long, names the place or planet you're in, repeats a phrase from
an earlier line there, or (in a `/do`) brings in a character the action
didn't name gets one more try, which counts as a second call. There
is never more than one more try. A line that only repeats is posted as it was
if the new one isn't better: it never turns into the plain line.

---

## Character posts

Tupperbox-style posting: speak as your character instead of yourself. It's
**on by default**. The bot's host or a GM can turn it off for the whole server,
and each player can turn it off for themselves.

- **To turn it off:** press **Posting as <name> ✓** on your `/character` sheet.
  Press it again to turn it back on. Your choice stays if you start over or
  leave and come back. If the sheet says character posts aren't running on
  this bot yet, nothing is reposted until the host sets them up.
- **What happens:**
  - Your message in a game channel, or in a room there, is reposted under your
    character's name and portrait, and your original is deleted.
  - The narrator remembers it as part of the scene (see **Story memory**). With
    the switch off, your messages are neither reposted nor remembered.
  - Attachments come along.
  - A reply shows whom it answers.
  - Reposted messages never ping anyone.
- **Posting as yourself:** start the message with `\`, `((` or `//`.
- **Left as typed:**
  - messages outside the place your character is in;
  - messages over 2,000 characters;
  - stickers, polls, forwards and voice messages;
  - files over 10 MB;
  - anything containing a word the server has blocked;
  - messages from a character whose name could be mistaken for one of the
    game's AIs or another active character.
- **Editing and deleting.** Discord's own Edit and Delete don't work on a
  repost, because the bot posted it. Instead:
  - `/edit` edits your latest post in that channel;
  - react ❌ on your own post to delete it;
  - right-click (or long-press on mobile) a post → **Apps**:
    - **Who posted this?** — anyone can check; only you see the answer;
    - **Edit character post** — only the author;
    - **Delete character post** — the author, or anyone who can manage
      messages.
  The `/character` sheet and `/help` remind you of these.
- **Your portrait shows publicly** on every post.
- **What is kept:** who posted which message, for 180 days. The text itself is
  not kept.

---

## Safety, reports and privacy

- **Checks on AI text:** everything the AI writes is checked before anyone sees
  it.
  - The checks are rules for a 13+ audience, code checks, a blocklist, and two
    separate safety AIs that must both approve the line.
  - If any check fails, the plain game line is posted instead.
  - If a safety AI's provider refuses even to read a text (yours or the AI's),
    or the safety AI runs out of room before it answers, that counts as the
    check failing it, not as the AI being down.
- **Checks on names, pronouns and bios:** blocklisted words are refused.
- **What others see of you:** players in the same place (in a private room,
  the same room) can `/look` at your
  character: its profile, and, the better they know your character, a phrase
  about your mood, a rough idea of your wealth and up to three pieces of gear.
  Never your exact money or mood.
- **Who knows whom:** the bot keeps how well each character knows each other
  one, until either starts over or leaves. To apply the daily and hourly limits, it keeps
  what was counted (whom, with whom, when, how much) for two days; never what
  you wrote.
- **Which room you're in:** the bot keeps which private room your character is
  in, if any, until you act in the place's channel, move on, start over or
  leave the server.
- **🚩 Report:** react 🚩 to any message the bot posted, including a character
  post. The mods get a private link to it, and the 🚩 disappears again so your
  report stays discreet.
- **What is sent to AI providers:** while AI is on, character and place names,
  profiles, `/do`, `/i`, `/rp` and `/roleplay` text, your own private room's name (with a `/do`),
  what you carry and, at a starport, what's in your ship's hold (with a `/do`),
  recent narration lines from the same place (or the same room) and the
  server's lore go to OpenRouter and the AI
  provider it routes to. The bot uses only providers that don't keep or train
  on what they receive.
- **The AI log:** every AI exchange is kept for 30 days for the server's GMs,
  as a record if something is reported.
- **Story memory:** the newest 50 lines of each place are kept: the
  narration (the game's own notices too: shuttles, deaths, the law and the
  weather, but not a harvest's end), and, while your **Post as character**
  switch is on, the text of your reposted posts. A line whose message is deleted or 🚩 reported is
  forgotten at once, and your own lines go when you start over or leave. The
  story notes and world events are kept until a GM clears them, and may name
  characters and places. All of it is sent to the AI provider with narration.

Full details: [Privacy Policy](PRIVACY_POLICY.md) and
[Terms of Service](TERMS_OF_SERVICE.md).

---

## Player command reference

| Command | What it does |
|---|---|
| **Begin Orientation** (button in #orientation) | Create your character, or start over from scratch |
| `/character` | Your sheet (with whom you know best); **Edit Character**; while character posts are on, **Posting as <name> ✓** (press to turn it off); `language:` your narration language |
| `/look who:<…>` | Look another character in your place (or your room) over; you notice more the better you know them |
| `/register` | Fallback character creation (no bio or traits) |
| `/do text:<…>` | Act in your own words (when AI narration is on); with no text, a short guide |
| `/i text:<…>` | The same as `/do` |
| `/rp text:<…>` | Roleplay only: a game action is turned down (when AI narration is on) |
| `/roleplay text:<…>` | The same as `/rp` |
| `/move` | Travel to a linked place |
| `/map` | Your private map |
| `/weather` | Weather where you are |
| **🚀 Book a seat** (starport's Departures board) | Book a seat on the next shuttle, any time; press again to cancel |
| `/charter` | Fly your own ship to another starport (uses fuel) |
| `/cargo load\|unload\|view` | Load or unload your ship at a starport, or see what's in it |
| `/inventory` | What you carry, what it weighs and how much you can carry |
| `/drop`, `/pickup` | Put down or take up an item here (`amount:` for several) |
| `/mine`, `/gather` | Start a harvesting session |
| `/craft` | Make something from a recipe available here |
| `/balance` | Your credits |
| `/buy`, `/sell` | Trade with the shop here |
| `/give`, `/trade` | Give items or credits, or swap items, with someone here |
| `/steal` | Try to rob someone here |
| `/hunt`, `/pillage` | Fight a creature, raid a ruin |
| `/loot` | Take items from a corpse here (`amount:` for several) |
| `/eat`, `/drink` | Consume food or drink for a mood effect |
| `/play rest\|socialize\|game` | Lift your mood (cooldown) |
| `/play coinflip\|dice bet:<n>` | Gamble at a gambling place |
| `/room create\|enter\|key\|revoke\|disband` | Private rooms |
| `/wanted`, `/accuse`, `/apprehend`, `/payfine` | The law |
| `/edit` | Edit your latest character post in this channel |
| `/profile` | Change your species, origin and demeanor (from the server's lists), and your name, pronouns, bio and portrait |
| **Who posted this?**, **Edit character post**, **Delete character post** | Right-click (or long-press) a character post → Apps |
| ❌ on your character post | Delete it |
| `/help` | List every command |
| `/ping` | Check the bot is alive |

---

## For GMs

GMs are server administrators, plus anyone with the role set by
`/gm config gm-role`. Every GM command is under `/gm`, except the AI and safety
tools, which are under `/ai`.

**Acting where your character is.** If you can see every place's channel, an
action typed in a place where your character isn't, or in a thread there, is
turned down: only you see "Your character isn't here, so nothing was done.
They're at #place.", and nothing happens. This covers `/do`, `/i`, `/rp`,
`/roleplay`, `/look`, `/move`, `/give`, `/trade`, `/steal`, `/accuse`,
`/apprehend`, `/buy`, `/sell`, `/pickup`, `/drop`, `/eat`, `/drink`, `/mine`,
`/gather`, `/hunt`, `/loot`, `/pillage`, `/craft`, `/play`, `/payfine`,
`/charter`, `/cargo load`, `/cargo unload` and `/room`. Commands that only show
you something, such as `/inventory`, `/cargo view`, `/map` or `/weather`, and the GM tools work anywhere, and so
does any command typed outside the places' channels (a bot-commands channel,
say). A message you write there isn't posted as your character either.

### Setting up a world
1. **Make a planet.** Create a Discord category for the planet, with one text
   channel per place. Then run `/gm world add-planet planet:<category>`. Any
   channels you add to the category later are registered automatically.
2. **Link places** so players can travel between them:
   `/gm link add a:<channel> b:<channel>`. Links work in both directions. You
   can also allow vehicles and set travel times and a fare.
3. **Set the start point** with `/gm config spawn location:<channel>`.
   Optionally, set a respawn point with `/gm config respawn`.
4. **Add species** players can pick: `/gm species add`. Optionally, set the
   trait choices offered (pronouns, origin, demeanor) with `/gm traits set`.
   Players pick from these at orientation and can pick again with `/profile`.
   The pronoun choices are orientation's quick picks; players can type any
   pronouns in orientation's form or later with **Edit Character**.
5. **Set up channels:**
   - `/gm config orientation-channel` (where new players start: the bot
     posts a **Begin Orientation** button there that stays, and welcomes each
     new member with one. Running it again posts a fresh button and removes
     the old one. If the bot can't post there, it tells you why);
   - `/gm config mod-feed-channel` (a private staff channel for safety and law
     alerts);
   - `/gm config error-channel`.
6. **Optional:**
   - weather: `/gm weather seed-defaults` makes two biomes, temperate and
     arctic. Then give places one: `/gm weather terraform-planet` for every
     place on a planet, or `/gm weather terraform` for one place.
     `/gm weather climate` sets it only for places added to that planet
     later;
   - starports: `/gm starport add`;
   - a prison: `/gm prison`;
   - items, shops, resources, recipes and encounters (the `/gm item`,
     `/gm shop`, `/gm resource`, `/gm recipe` and `/gm encounter` groups);
   - weights: `/gm item define weight:` sets what an item weighs in kg (0 to
     100,000, to 0.01; 1 if you don't say). `/gm item carry-limit base:
     per-energy:` sets what characters can carry (200 and 2);
   - ships: define an item with `kind:ship` and `unique:True`, then
     `/gm ship spec`. Its `hold:` is what the ship can carry in kg (10,000 if
     you don't say).

**Changing an item later.** If you define an item again, everything you leave
out stays as it was, so you can set just its weight. `/gm item give` works even over a
player's limit, and tells you when it puts them over. If you take away a ship,
remove its type or make it something other than a ship, its cargo goes to
whoever or wherever the ship was. You can't look into a player's hold.

### GM command groups

| Group | For |
|---|---|
| `/gm world` | Planets (categories) |
| `/gm link`, `/gm travel` | Travel links between places; default walk time |
| `/gm config` | Spawn, respawn, channels, GM role, AI names, the bot's own name, narration, character posts, wanted rules |
| `/gm species`, `/gm traits` | What players can pick at orientation and in `/profile` |
| `/gm player` | Move, release, restore, back up, kill or grant to a player; set or clear wanted; clear a portrait; block from AI |
| `/gm condition`, `/gm biome`, `/gm weather` | Weather (a condition's name and emoji: up to 100 characters each) |
| `/gm map` | Map detail threshold |
| `/gm starport`, `/gm ship`, `/gm charter` | Shuttles (each starport gets a pinned Departures board; `interval:` sets how often shuttles leave), ships, their holds and fuel |
| `/gm prison` | Prison planet and cells |
| `/gm item`, `/gm shop`, `/gm resource`, `/gm node`, `/gm recipe` | Items and their weights, how much characters can carry, shops, harvesting, crafting |
| `/gm encounter`, `/gm spawn` | Hunts and ruins |
| `/gm economy`, `/gm steal` | Gambling, the engagement drip, theft odds |

### AI and safety (`/ai`)
- `/ai status` shows the safety status (classifiers, pause, mod-feed and
  blocklist), the lore, and the narrator's voice and style, and warns if story
  memory is waiting for an update.
- `/ai audit` shows recent AI exchanges (30 days are kept). Add a player to see
  only theirs.
- `/ai blocklist add|remove|list` manages this server's own blocked words.
- `/ai resume` lifts an automatic safety pause early.
- `/ai lore template|set|show|clear` manages the world lore the narrator draws
  on. Lore is a `.md` or `.txt` file of up to 16,000 characters, and it is
  checked before it is saved.
- `/ai story show|edit|clear` handles the narrator's story memory.
  - `show place:` gives a place's story notes (when, and by the narrator or
    which GM) and its world line; with no place, every place's world line.
  - `edit place:` shows them with an **Edit** button. The form takes the notes,
    one point per line (up to 8 and 120 words), and the world line (none for a
    private room). It is checked like the narrator's own notes before it is
    saved. Long notes are shown cut after a whole point.
  - `clear` clears one place's notes and world line, or, with no place and a
    confirm, every place's. The recent lines stay.
  - The narrator keeps the notes itself: at most 100 updates a day, and none
    once 80% of the day's AI calls are used.
  - Rarely, story memory is still being updated after a restart. Until it is,
    the narrator's own lines and notes aren't updated and can't be edited;
    players' posts are still kept. It's tried again every 5 minutes.
- `/ai voice set|show|clear` sets the narrator's voice in your own words: how
  it speaks, such as tone, mood, vocabulary or humour, in up to 500
  characters. It replaces the built-in "benevolent and curious" manner, and it
  is checked before it is saved. A voice can't ask for content the rules
  forbid, insult the players, change the rules, or decide what happens.
- `/ai style` sets **creativity**: low (plain), medium (the default) or high
  (vivid). It changes only the style, never the length or the facts.
  `language:` sets the server's narration language for all AI narration
  (default English; start typing to choose). A player's own choice
  (`/character language`) wins for narration about them, and players can make
  it on any server. With no options, `/ai style` shows the current settings.
- `/gm config narration` turns narration on or off, sets the daily and
  per-player limits and how many recent lines from a place the narrator sees,
  with no time limit (`scene-lines`, 0 to 20, default 12; 0 turns off the
  recent lines and the story notes), and with no options shows the status.
- `/gm player ai-block` keeps one player's actions away from the AI.
- `/i` is another name for `/do` (it replaced `/me`, which Discord already
  has), and `/rp` and `/roleplay` are `/do` for roleplay only. `/ai audit`
  lists all four as a `/do`, and marks an `/rp` or `/roleplay` with "/rp". If
  you've limited who can use `/do`, or where, in Discord's **Server Settings →
  Integrations**, set the same for `/i`, `/rp` and `/roleplay`: Discord keeps
  those settings for each command separately, so a limit you set on `/me`
  doesn't carry over.

### Character posts
They're on by default. For them to work:
1. The bot's host switches on the Message Content intent (see the
   [README](../README.md#character-posts-setup)). Until then nothing is
   reposted, and `/gm config character-posts` says so.
2. The bot needs **Manage Webhooks** and **Manage Messages** in game channels.
   Without them, messages stay as typed and the mod-feed is told.
3. To turn them off for the server: `/gm config character-posts enabled:false`.

The full rules, numbers and defaults are in
[GAME MECHANICS — UNIFIED](specs/GAME%20MECHANICS%20-%20UNIFIED.md).
