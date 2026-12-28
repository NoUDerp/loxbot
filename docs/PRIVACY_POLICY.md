# Privacy Policy — loxbot

**Last updated: 2026-12-28**

> **Fill in the placeholders** in `[BRACKETS]` before publishing. This is a
> plain-language template describing how loxbot actually handles data — it is
> **not legal advice**. If your community is large, monetized, or subject to laws
> like the GDPR or CCPA, have a lawyer review it.

This Privacy Policy explains what data the **loxbot** Discord bot (the "Service"),
operated by **[OPERATOR NAME]** ("we", "us") within **[SERVER / COMMUNITY NAME]**
(the "Server"), collects, why, and how it is handled. By using the Service you
agree to this Policy. It supplements the [Terms of Service](./TERMS_OF_SERVICE.md)
and Discord's own [Privacy Policy](https://discord.com/privacy).

## 1. What we collect

loxbot stores only the minimum data needed to run the game, in a database
controlled by the Server operator:

- **Discord user ID** — the numeric ID of your account (not your username,
  email, or password). It is the key that links you to your character.
- **Character data you create** — chosen character name, species, traits, bio
  and portrait image link, current location, imprisonment status.
- **Gameplay state** — your inventory and what is in your ships' holds (item stacks and unique items, including
  each unique item's history of events such as created/traded/stolen/looted),
  credit balance, mining/travel/flight state (with any shuttle seat booked
  ahead), discovered locations, and how well your character knows each other
  character (a number per pair, from your in-character messages and posted
  `/do` lines where they are, gifts and trades by their worth, and looks). To
  apply its daily and hourly limits, the bot keeps what was counted (whom, with whom,
  when, how much; never what was written) for about two days, cleared every
  hour after that.
  It also keeps which private room your character is in, if any (the room and
  since when), until you act in the place's channel, move on, start over or
  leave the Server, or the room is closed.
  Skill points from the old Perception skill (replaced on 2026-12-17), with the
  places that raised them, are no longer used, and go with the character.
- **What others can see with `/look`** — another player in the same place (in
  a private room, the same room) can
  see your character's profile (portrait, species, pronouns, origin, demeanor,
  bio; a bio or pronouns the safety check refused are withheld), and, the
  better they know your character, a phrase about your mood, a rough idea of your wealth
  (never the number) and the names of up to three pieces of gear you carry.
- **What others see when you look** — when you look around, look someone over
  or check your things (pack, ship's hold, credits, map, weather, wanted list) through
  `/do`, a short line in the channel says so ("Vael looks around.", "Vael
  looks Kestrel over.", "Vael checks a credit chit."), at most once every 10
  minutes for the same act in the same place. What you saw is never posted.
  The bot remembers when it last posted such a line only in memory, until it
  restarts. `/look` itself posts nothing unless the character notices you.
- **Gifts** — when you give an item or credits (`/give`, or `/do`), a line
  is narrated where you are ("Kestrel hands some credits to Vael."), and the
  player you give to is pinged with it. A credit gift's amount is never posted
  or sent to the narrator; through `/do`, what you typed (amount included) is
  read by the AI that works out what you meant and kept in the AI log, like
  any `/do` text.
- **Law-system records** — "wanted" status (crime, fine, expiry) and logs used to
  enforce gameplay rules, specifically theft attempts (thief, victim, location,
  outcome, time) and accusations (accuser, target, time).

loxbot also reads server/channel/role/membership information from Discord as
needed to manage **channel visibility** (per-user view permissions) and to assign
a **role** reflecting in-game status (e.g. a "wanted" role).

**While AI narration is on** (it is on by default wherever the bot's operator has set up an AI service; a GM can turn it off with `/gm config narration enabled:false`), loxbot also keeps:

- **An AI log**, for moderation only: for each line the AI was asked to write, the
  game's own description of the event (which can include character and place
  names), the AI's reply, the safety checks' result, whether the reply was posted
  or replaced, the time, the channel, and the user ID of the player whose action
  it described. GMs can read it. It is deleted automatically after **30 days**
  (see Section 6).
- **What you type into `/do`** (or `/i`, its other name, or `/rp` and `/roleplay`, its roleplay-only form), in the same log and for the same 30 days: your
  text, the action the AI took it to mean, any question it asked you and your
  answer's result, what was posted, and the safety checks' results — kept even
  when your text was refused. Your `/do` text is never posted in the channel;
  only the AI's narration of the result is.
- **Your character profile's safety check**, in the same log and for the same
  30 days: the profile as the narrator would read it (name, traits and the
  first ~600 characters of your bio) and the checks' result — kept even when
  your bio didn't pass — plus, with your character, a fingerprint of the
  profile last checked and how many checks you have used today. GMs can read
  the log.
- **Recent scene lines** (story memory, since 2026-12-28) — each line the
  narrator posts (including the game's own notices of shuttles, deaths, the law
  and the weather, but not a harvest's end), and, **while your Post as character switch is on**, the text
  of each of your messages the bot reposts as your character, with your
  character's name, your user ID, the channel, the message ID and the time.
  They let the narrator carry on the scene (Section 7). The newest **50 lines
  of each place** are kept (up to 100 while some aren't yet summarized), with
  no time limit; older ones are deleted. A line is deleted at once when its
  message is deleted or reported with 🚩, and your own lines when you start
  over or leave the Server. Editing a reposted post updates its line (story
  notes already written keep what they said until the next update or a GM edits
  them). What you type into `/do` is not kept here, though a narration may
  quote what a character said.
- **Story notes and world events** — a short summary of what has happened in
  each place (at most 8 points), and one line per place about notable events
  that narrators elsewhere may hear of, written by the AI from the scene lines
  (or by a GM). They may name characters and places, and are kept **until a GM
  clears them** (`/ai story clear`); a line reported with 🚩 that was already
  summarized clears its place's notes, which are then rebuilt from the lines
  left. A private room's notes are used only in that room and never give a
  world event (its narration still hears the world events).
- **Safety counters** — how many times in the last hour a player's or the
  server's AI text was flagged, used to pause AI automatically.
- **World lore a GM uploads** (`/ai lore set`), kept until a GM clears it, with
  the user ID of the GM who saved it and when. Each upload, refusal and clear is
  also in the 30-day log.

**Message notices.** Discord tells loxbot when a message is sent or deleted in
a channel it can see (since 2026-12-19, so that a deleted narration line is
forgotten). Unless character posts are on, these notices carry no text.
loxbot uses them to forget the records of a deleted message and keeps the last
few in memory for at most 30 minutes. It stores nothing else from them, except
that, while character posts are on for you, the text of a message it reposts as
your character becomes a recent scene line (Section 1).

**While character posts are on** (on by default since 2026-12-17: the bot's
operator or a GM can turn them off for a server, and **you** can turn them off
for yourself from your `/character` sheet at any time), loxbot reads the messages you send in
the server's game channels, reposts each one under your character's name and
portrait image, and deletes your original. It keeps, for **180 days**, a record
of which reposted message is yours (the message ID, your user ID, the channel and
the time) so that people can see who posted it ("Who posted this?"), you can edit
or delete it, and a 🚩 report reaches the right person. That record does **not**
keep the text: the reposted message itself stays in Discord like any other message.
While your switch is on, the text of each reposted message is also kept as a
**recent scene line** for the narrator (see Section 1, and Section 7 for what
is sent to the AI provider); turn the switch off and your messages are no
longer reposted or remembered.
Messages that start with `\`, `((` or `//` are left alone. Your **portrait image**
link becomes public in those channels as the reposted message's avatar.

**Wherever the bot can read messages** (the operator's setting character posts
need), it also counts each message you write in a game channel toward how well your
character knows the others there, even if character posts are off for you or
the server (see Section 1). It keeps no text and no message, only what was
counted.

**If you report a message** by reacting 🚩 to it, loxbot records your user ID, the
message's ID and channel, and the time, in the same 30-day log, and tells the
server's moderators who reported which message (the report does not copy the
message's text).

## 2. What we do NOT collect

- We do **not** store the **content of your chat messages**. (What you type into
  the bot as part of the game — a character name or bio, or a `/do`, `/i`, `/rp` or `/roleplay` action — is
  stored as described in Section 1. With character posts on, the bot reads your
  messages in game channels to repost them, but keeps only the record described
  in Section 1, not the text.)
- We do **not** collect real names, email addresses, phone numbers, IP
  addresses, passwords, or payment information.
- We do **not** use tracking cookies or advertising identifiers.
- We do **not** sell, rent, or share your data with third parties for marketing.

## 3. Why we use it

Your data is used **only** to operate the game: to place and move your character,
maintain your inventory and economy state, enforce rules (law/"wanted",
anti-abuse), persist progress across restarts, and let GMs administer the world.
The AI log, safety counters and reports exist only to keep the AI's output safe
and to let moderators look into a report; they are not used to profile anyone.

## 4. Legal basis (where applicable)

Where laws such as the GDPR apply, our basis for processing is your **consent**
(given by choosing to use the bot) and our **legitimate interest** in operating
the game you are playing.

## 5. How it is stored and protected

- Data lives in **SQLite database files** (one per Discord server) hosted by the operator
  (for example, in a container volume). It is not a public service.
- Access is limited to the operator and the bot process. The operator may keep
  **backups** of the database for reliability.
- No system is perfectly secure; we cannot guarantee absolute security, but we
  store no passwords or financial data and keep collection minimal.

## 6. Retention

- Game data is kept while you participate. When you **leave the Server**, your
  character is **retired**, and how well it knew others, and others knew it, is
  deleted.
- When you **start over from scratch** (the Begin Orientation button), your
  old character's game data is **deleted**: its name, profile, money, items,
  places found, rooms, skills, and how well it knew others and others knew it
  (with other players' records of looking at it). Records about you, not the character, stay as described above: the AI
  log and reports, the character-post record, the narrator's own scene lines and
  the story notes (deleted on their schedules, or by a GM),
  the theft and accusation history and any past wanted record (kept while the
  game runs), the remains your old character left behind, your narration
  language and your character-posts switch.
- The **AI log and reports** are deleted automatically once they are **30 days**
  old (checked every hour, and whenever the log is written or read). Safety
  counters only cover the last hour and are cleared every hour.
- **Recent scene lines** are kept by count, not by age: the newest 50 of each
  place (up to 100 while some aren't summarized yet; checked every hour and
  whenever a line is recorded). A line goes at once when its message is
  deleted or reported, and your own lines when you start over or leave.
- **Story notes and world events** are kept until a GM changes or clears them.
- The **record of who posted which character post** is deleted automatically
  once it is **180 days** old (the reposted messages themselves stay in Discord
  until someone deletes them).
- You may request **deletion** of your stored game data (see Section 8). After
  deletion, residual copies may persist in **backups** until those backups rotate
  out (typically within **[e.g. 30 days]**).

## 7. Sharing

We do not share your data except:

- with **Discord**, as inherent in the bot operating on their platform (subject
  to Discord's Privacy Policy);
- **when AI narration is on:** the game's description of each event — including
  character names, place names and the weather — is sent to **OpenRouter**
  (openrouter.ai) and the AI provider it routes the request to, which write the
  narration and run the safety checks on it. When you use **`/do`** (or **`/i`**, **`/rp`** or **`/roleplay`**), what you type
  is sent the same way — first to the safety checks, then, if it passes, to the
  AI that works out what you meant — together with a summary of your character's
  situation (their name, where they are, and whether that is inside a private
  room (never the room's name, unless it is your own), what they carry and their credits,
  the names of the other characters there, whether they are wanted and for
  what, their ships and, at a starport, what is in the ships' holds, their private room's name and who holds its keys, and
  whose remains lie there). Your **character profile** — pronouns, species,
  background, demeanor and the first ~600 characters of your bio — is sent with
  the narration of your own actions, of another player's `/do` that names
  your character or gives to, trades with, steals from, accuses or
  apprehends it, and of another player's `/give` to your character, so the
  narrator can describe your character; your bio is
  sent to the safety checks first, together with the rest of your profile
  (name, pronouns and traits), when you save it (or when the narrator first
  needs it), and is used only if it passes. Pronouns you type yourself are
  checked the same way even without a bio, unless they are plain pronoun
  words (like they/them or xe/xem). Story memory (since 2026-12-28): with each
  narration request in a place, up to 12 of its recent scene lines (a GM can
  set 0 to 20), however old — the bot's narration and players' reposted posts,
  with character names — its story notes, the world events of other places,
  and the names of the characters there now. The AI that works out what a
  `/do` meant gets the place's story notes and its last 4 lines (never the
  world events). A reposted post is sent to the safety checks before its first
  use, and one they refuse is never used. To keep the notes, a few scene lines
  at a time are sent to the AI to be summarized, and the summary is sent to the
  safety checks before it is kept. If a GM has uploaded world lore, it is sent with
  each narration request, and an upload is sent to the safety checks before it
  is saved. No Discord IDs are sent. loxbot asks
  OpenRouter to use only providers that do not store requests or train on them,
  and nothing you send is used to train AI models. OpenRouter's and the
  provider's own terms apply; and
- where **required by law** or to protect the rights, safety, or security of the
  Server and its members.

Note that in-game actions are visible to other players as part of normal
gameplay (e.g. a public "caught stealing" message, or a death announcement). This
is gameplay, not a disclosure of personal data.

## 8. Your choices and rights

- **Access / deletion:** you may ask what game data we hold about you and request
  its deletion by contacting **[CONTACT — email or Discord handle]**.
- **Stop processing:** you can remove your character from active play by leaving
  the Server; you can also ask us to delete your data.
- Depending on your location, you may have additional rights (access, correction,
  erasure, objection). Contact us to exercise them.

## 9. Children's privacy

The Service is not directed to anyone under Discord's minimum age (at least 13,
or higher where required). We do not knowingly collect data from anyone below
that age. If you believe a child has provided data, contact us and we will delete
it.

## 10. Changes to this Policy

We may update this Policy at any time. Material changes will be announced in the
Server. Continued use after changes take effect means you accept the updated
Policy.

## 11. Contact

Questions or data requests: **[CONTACT — email or Discord handle]**, operated by
**[OPERATOR NAME]**.

---

*loxbot is an independent community project and is not affiliated with or
endorsed by Discord Inc.*
