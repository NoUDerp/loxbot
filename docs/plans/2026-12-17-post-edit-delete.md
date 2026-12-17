# Editing and deleting character posts — 2026-12-17

The user: "swapping the user messages for their character causes the messages
to be uneditable or deletable by the author (as they are no longer the
original author). do you have any solution for this problem?" Then: "build all
three".

Discord shows Edit and Delete only on your own messages, and a repost is the
webhook's. The message menus (**Apps** → Edit / Delete character post) already
worked, but were hard to find. Three additions, as on other proxy bots:

1. **❌ to delete.** `handleDeleteReaction` (`src/discord/postReactions.ts`):
   this bot's webhook post, by its author only. Anyone else's ❌, a
   moderator's too, is just a reaction: moderators, and posts past the
   180-day record, have the Delete menu. (First built to let moderators ❌
   too; the review pointed out a casual ❌ meaning "no" would delete with no
   log.)
2. **`/edit`.** The latest character post by the player in this channel or
   room, in the menu's form. Records of messages deleted while the bot was
   away are dropped, up to 3 back. `Command.defer: false` lets the form be
   the first reply.
3. **Hints.** The `/character` sheet's posting note, and `/help` while
   character posts are on.

Shared: the form and the delete move to `src/discord/postActions.ts`, used by
the menus, `/edit` and ❌.

Review fixes: `/edit` forgets a record only on Unknown Message (a missing
permission or an outage once erased the records of posts that still
existed), fetches its 3 at once, and points to the menu without the Message
Content intent. A slash command's public reply has the app's own id as its
webhook id, so it was taken for a post by ❌, the menus and 🚩; now it isn't.

Found on the way: `/help` was 1,972 characters, and `/edit` takes it past
Discord's 2,000 for a message, which would have failed to send. It's now an
embed (4,096).
