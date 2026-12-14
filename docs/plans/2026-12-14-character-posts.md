# Characters post their players' messages — plan

**Goal (user, 2026-12-14):** "my character would replace the sender when typing
regular messages in game locations", like Tupperbox: a player types in a
location channel (or a room thread there) and the message is reposted under
their character's name and portrait. Each server has its own characters, so the
name and picture are already per server. Branch `feat/character-posts`, stacked
on `feat/character-profiles` (both touch the same docs): merge profiles first;
merging posts alone would carry profiles along.

What the user was told (2026-12-14) and this plan keeps: opt-in per player, a
`\` prefix for out-of-character, Edit/Delete and "who wrote this" in the message
menu, 🚩 reports finding the real author, quoted replies, re-uploaded
attachments, GMs able to clear a portrait, expiring Discord image links
handled.

## Switches

1. **Operator** (`CHARACTER_POSTS=true` in `.env`, default off): only then does the
   bot ask Discord for the `GuildMessages` and privileged **Message Content**
   intents. Asking for a privileged intent the Developer Portal hasn't enabled
   makes Discord refuse the login, so this stays off until the operator has
   switched it on there.
2. **Server** (`/gm config character-posts enabled:`, default **off**): a GM turns
   it on. The bot needs **Manage Webhooks** (new permissions integer
   `361716870208` = the old one + Manage Webhooks; Manage Messages it has).
   Missing it → messages stay as typed, and the mod-feed is told once per
   restart.
3. **Player** (a button on the `/character` sheet, **default off — opt-in**, as
   the user was told): "Post as <name>: on/off".

## What gets reposted

A message is reposted only if all hold, else it stays exactly as typed:
- server and player switched on; a human author (not a bot, webhook or system
  message); in a guild;
- the channel is an active location, or a room thread whose location it is;
- the author's character is active and **at that location** (not in transit);
- it doesn't start with `\`, `((` or `//` (out of character);
- content ≤ 2,000 characters (webhook limit; Nitro allows 4,000), no stickers
  or polls, attachments ≤ 10 MB in all;
- no word on the built-in or server blocklist (left under the player's own name
  for the mods, never carried by the bot);
- a usable webhook name: the character name (≤ 32 already), without
  "discord"/"clyde" or exactly "everyone"/"here" (else left as typed);
- an allowed message type: default or reply only — forwards, voice messages,
  polls, system messages and any unknown type stay as typed.

## How

- One webhook per parent channel: first fetch the channel's webhooks and reuse
  the one this bot owns (survives restarts; Discord allows 15 per channel), else
  create "Character posts". One creation in flight per channel. On an
  unknown-webhook error (someone deleted it), forget it and recreate once.
  Threads use `threadId`. Check against Discord's docs, not memory: webhooks
  into private and archived threads, rate limits, attachment link expiry.
- Sends are serialized per channel (the `channelQueues` pattern in
  `narratedLine.ts`), so a short text can't overtake an earlier image upload.
- Send first, with `allowedMentions: { parse: [] }` (the original already
  pinged), `username` = character name, `avatarURL` = the portrait if `https:`
  and not an expired Discord attachment link (`ex=` in the past), else the
  member's server avatar; attachments re-uploaded; a reply becomes a first line
  `-# ↪ replying to <name>: <jump link>`.
- Then record `character_posts(message_id PK, user_id, channel_id, at)` and delete
  the original. If the delete fails, delete the copy (never two).
- Retention: rows older than 180 days are pruned with the AI audit (a new
  choice, to state to the user and in the privacy policy); after that "Who
  posted this?" can't answer.
- Plain player text: no AI, no cost. Nothing is stored but the mapping.

## Portraits go public

Until now `portrait_url` showed only on the player's own sheet; posting makes it
public, and nothing checks images. So: the form's label says it is shown
publicly when you post as your character; a GM can clear any player's portrait
(`/gm player clear-portrait`) and the mod-feed line says so; 🚩 on a character
post reaches the mods like any report.

## 🚩 reports

`reportReactions.ts` today handles messages the bot wrote. A character post is
written by a webhook: look it up in `character_posts` and report the real
player (link, player, "character post") — never the webhook.

## Message menu commands (right-click → Apps)

- **Who posted this?** — anyone, private reply: "@player, as <name>" (or "not a
  character post").
- **Edit character post** — the author only: a form prefilled from the target
  message (no fetch before `showModal`; the reply header kept out of the form
  and put back), `setMaxLength(2000)` → the same checks as a new post
  (blocklist, length, no parsed mentions) → the webhook edits it, with the
  thread id. Not deferred (a form must be the first reply).
- **Delete character post** — the author, or anyone with Manage Messages.

The router learns message menu commands (`isMessageContextMenuCommand`), with
`defer: false` for the form one; `Command` gets a context-menu variant. Grep
everything that walks `client.commands` assuming slash shape (`help.ts`,
`commandSync.ts`, `deploy-commands.ts`). `/gm` is at 7,463 of Discord's 8,000
characters: re-measure after adding options, and check the `config` group's
subcommand count against Discord's 25.

## Tasks

1. env flag (`env.ts`, `.env.sample`, the compose pass-through) + intents;
   `character_posts` table + repo; config + player switch columns. Tests.
2. `src/world/characterPosts.ts`: `planCharacterPost(db, msg)` (pure decision
   with the reason when skipped), `webhookName`, reply prefix. Tests.
3. `src/discord/characterPostFlow.ts` + `src/events/messageCreate.ts`: webhook
   cache, send, record, delete, fallbacks, the once-per-restart permission
   alert. Tests with stubs.
4. Router + `Command` type for message menus; the three commands. Tests.
5. `/gm config character-posts`; sheet button. Tests.
6. Docs: unified docs, tests.md, README (setup: portal switch, env, permissions
   integer), privacy policy and terms (the bot reads messages in game channels
   when on, reposts and deletes them, keeps who-posted-what 180 days),
   PROJECT_STATUS; the readme's "do not grant Manage Webhooks" line changes.
   Whole-branch review. Report it as built but not tried live.
