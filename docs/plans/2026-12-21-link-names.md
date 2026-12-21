# Link-shaped character names are refused (2026-12-21)

**Ask:** "make registration refuse link-shaped names".

**Why:** character names are posted in arrival, departure and other plain
lines, some of which don't escape markdown. A name like `[x](link)` would show
there as a link, and `<@123>` as a mention.

**Change:** `characterNameProblem` (`src/world/character.ts`), used by
`/register`, the orientation form and `/character` Edit, refuses a name that
matches `LINK_SHAPED`, with "That name looks like a link or a mention.":

- a masked link: `](`;
- a web address: `://` (any scheme) or `www.`;
- a Discord invite: `discord.gg/…`, `discordapp.gg/…`, `discord.com/invite/…`;
- a mention or channel link: `<@…>`, `<@!…>`, `<@&…>`, `<#…>`, `</…>`.

Still allowed: brackets and parentheses on their own ("Vael [Ret]", "Kes (the
Red)"), dots and colons ("Dr. Mara Voss", "K:7"), "<3".

**Existing names:** the live server has none that match, so nothing to
migrate. A name saved before this rule keeps working; it's only checked when
set.

**Not changed:** the plain lines themselves still post names unescaped. With
no link-shaped names possible, that's harmless.
