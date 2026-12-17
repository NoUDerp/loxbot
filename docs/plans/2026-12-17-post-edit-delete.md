# Editing and deleting character posts — 2026-12-17

The user: "swapping the user messages for their character causes the messages
to be uneditable or deletable by the author (as they are no longer the
original author). do you have any solution for this problem?" Then: "build all
three".

Discord shows Edit and Delete only on your own messages, and a repost is the
webhook's. The message menus (**Apps** → Edit / Delete character post) already
worked, but were hard to find. Three additions, as on other proxy bots:

1. **❌ to delete.** `handleDeleteReaction` (`src/discord/postReactions.ts`):
   this bot's webhook post, by its author or anyone with Manage Messages
   there; past the 180-day record, only the latter. Anyone else's ❌ is just a
   reaction.
2. **`/edit`.** The latest character post by the player in this channel or
   room, in the menu's form. Records of messages deleted while the bot was
   away are dropped, up to 3 back. `Command.defer: false` lets the form be
   the first reply.
3. **Hints.** The `/character` sheet's posting note, and `/help` while
   character posts are on.

Shared: the form and the delete move to `src/discord/postActions.ts`, used by
the menus, `/edit` and ❌.

Found on the way: `/help` was 1,972 characters, and `/edit` takes it past
Discord's 2,000 for a message, which would have failed to send. It's now an
embed (4,096).
