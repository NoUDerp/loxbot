# AI Identity (Rename + Voice) — Implementation Plan (Phase 5 of 6)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename the bot to a configurable in-story AI name (default "The Mesh") — it sets its own server nickname per guild and signs its structured messages — with a reserved seam for a future second (MUD) voice and a designed-but-unwired anonymous mod-feed.

**Architecture:** Config carries `world_ai_name`, a reserved `mud_ai_name`, and `mod_feed_channel_id`; `getVoiceName(db, which)` resolves the active voice. A thin `src/discord/aiIdentity.ts` adapter provides `syncBotNickname(guild, db)` (best-effort self-nickname), `aiFooter(db)` (an embed footer with the AI name), and `postModFeed(client, db, text)` (the deferred watcher seam — no-op until a channel is configured, wired to nothing yet). Nickname sync runs in `setupGuild` (covering startup + guild-join) and after `/gm config ai-name`. The AI footer is added to the bot's three structured embeds (weather, error, character). Plain-text world flavor lines are left as ambient narration.

**Tech Stack:** TypeScript ESM (NodeNext, strict), better-sqlite3, discord.js v14, Vitest.

**Source spec:** `docs/specs/2026-07-04-stellarmeshed-living-world-design.md` §5.

## Global Constraints

- ESM + NodeNext: every relative import includes the `.js` extension.
- Pure-core (`src/world`, `src/db`) must not import `discord.js`. `src/discord/*` adapters may.
- The bot's self-nickname and any Discord I/O are **best-effort**: a failure (missing permission, etc.) is caught and swallowed with a `console.warn`, never thrown — mirroring `src/discord/identity.ts`.
- `world_ai_name` defaults to **"The Mesh"**; `getVoiceName(db,'mud')` falls back to the world name when `mud_ai_name` is unset. Only the world voice is used this phase.
- The **anonymous watcher is deferred**: this phase adds only the `mod_feed_channel_id` config + a `postModFeed` helper (no-op if unset). Do NOT wire any events to it.
- After each task: `npm test`, `npm run build`, `npm run lint` — all green/clean before commit.

---

## File map

- Modify `src/db/repositories/config.ts` — `world_ai_name`/`mud_ai_name`/`mod_feed_channel_id` accessors + `getVoiceName`.
- Create `src/discord/aiIdentity.ts` — `syncBotNickname`, `aiFooter`, `postModFeed`.
- Modify `src/discord/guildSetup.ts` — call `syncBotNickname` in `setupGuild`.
- Modify `src/commands/gm.ts` — `/gm config ai-name | mud-ai-name | mod-feed-channel`.
- Modify `src/discord/weatherDisplay.ts`, `src/discord/errorReporter.ts`, `src/discord/characterSheet.ts` — add the AI footer.
- Tests: `src/db/repositories/config.test.ts`.

---

### Task 1: AI-identity config + `getVoiceName`

**Files:**
- Modify: `src/db/repositories/config.ts`
- Test: `src/db/repositories/config.test.ts` (append)

**Interfaces:**
- Produces:
  - `getWorldAiName(db): string` (default `'The Mesh'`) / `setWorldAiName(db, name)`.
  - `getMudAiName(db): string` — falls back to the world name when unset / `setMudAiName(db, name)`.
  - `getModFeedChannelId(db): string | undefined` / `setModFeedChannelId(db, id)`.
  - `getVoiceName(db, which: 'world' | 'mud' = 'world'): string`.

- [ ] **Step 1: Write the failing test**

Append to `src/db/repositories/config.test.ts`:

```ts
import {
  getWorldAiName, setWorldAiName, getMudAiName, setMudAiName,
  getModFeedChannelId, setModFeedChannelId, getVoiceName,
} from './config.js';

describe('AI identity config', () => {
  it('defaults world AI name to The Mesh and persists', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getWorldAiName(db)).toBe('The Mesh');
    setWorldAiName(db, 'Aletheia');
    expect(getWorldAiName(db)).toBe('Aletheia');
  });

  it('mud name falls back to the world name until set', () => {
    const db = new Database(':memory:');
    applySchema(db);
    setWorldAiName(db, 'Aletheia');
    expect(getMudAiName(db)).toBe('Aletheia');   // fallback
    expect(getVoiceName(db, 'mud')).toBe('Aletheia');
    setMudAiName(db, 'Vox');
    expect(getMudAiName(db)).toBe('Vox');
    expect(getVoiceName(db, 'mud')).toBe('Vox');
    expect(getVoiceName(db)).toBe('Aletheia');    // world default
  });

  it('mod feed channel is unset until configured', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(getModFeedChannelId(db)).toBeUndefined();
    setModFeedChannelId(db, '123');
    expect(getModFeedChannelId(db)).toBe('123');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/db/repositories/config.test.ts`
Expected: FAIL — accessors not exported.

- [ ] **Step 3: Implement**

Append to `src/db/repositories/config.ts`:

```ts
export const getWorldAiName = (db: Db): string => getConfig(db, 'world_ai_name') ?? 'The Mesh';
export const setWorldAiName = (db: Db, name: string): void => setConfig(db, 'world_ai_name', name);

/** The MUD voice name; falls back to the world voice until a distinct one is set. */
export const getMudAiName = (db: Db): string => getConfig(db, 'mud_ai_name') ?? getWorldAiName(db);
export const setMudAiName = (db: Db, name: string): void => setConfig(db, 'mud_ai_name', name);

export const getModFeedChannelId = (db: Db): string | undefined => getConfig(db, 'mod_feed_channel_id');
export const setModFeedChannelId = (db: Db, id: string): void => setConfig(db, 'mod_feed_channel_id', id);

export function getVoiceName(db: Db, which: 'world' | 'mud' = 'world'): string {
  return which === 'mud' ? getMudAiName(db) : getWorldAiName(db);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/db/repositories/config.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db/repositories/config.ts src/db/repositories/config.test.ts
git commit -m "feat(ai): world/mud AI name + mod-feed config and getVoiceName"
```

---

### Task 2: `aiIdentity.ts` adapter (self-nickname, footer, mod-feed seam)

**Files:**
- Create: `src/discord/aiIdentity.ts`
- Modify: `src/discord/guildSetup.ts` (call `syncBotNickname` in `setupGuild`)

**Interfaces:**
- Consumes: `getWorldAiName`, `getModFeedChannelId` (config).
- Produces:
  - `syncBotNickname(guild: Guild, db: Db): Promise<void>` — best-effort set the bot's OWN server nickname to `getWorldAiName(db)` (32-char cap; swallow failures).
  - `aiFooter(db: Db): { text: string }` — `{ text: getWorldAiName(db) }`, for `EmbedBuilder.setFooter`.
  - `postModFeed(client: Client, db: Db, text: string): Promise<void>` — the deferred watcher seam: if `mod_feed_channel_id` is set and is a text channel, send `text`; otherwise no-op. (Not wired to any event this phase.)

Adapter task — no unit test; verify via build/lint + full-suite green + manual note.

- [ ] **Step 1: Create the adapter**

Create `src/discord/aiIdentity.ts`:

```ts
import { ChannelType, type Client, type Guild } from 'discord.js';
import { getModFeedChannelId, getWorldAiName } from '../db/repositories/config.js';
import type { Db } from '../types.js';

/** Best-effort: set the bot's own server nickname to the configured AI name. */
export async function syncBotNickname(guild: Guild, db: Db): Promise<void> {
  const name = getWorldAiName(db).slice(0, 32);
  const me = await guild.members.fetchMe().catch(() => null);
  if (!me) return;
  if (me.nickname === name) return;
  await me.setNickname(name).catch((err) => {
    console.warn(`Could not set bot nickname in ${guild.id}: ${err instanceof Error ? err.message : err}`);
  });
}

/** Embed footer attributing a message to the world AI voice. */
export function aiFooter(db: Db): { text: string } {
  return { text: getWorldAiName(db) };
}

/**
 * Deferred anonymous-watcher seam: mirror a flagged event into the private
 * mod-feed channel if one is configured. No-op until `mod_feed_channel_id` is
 * set. Not wired to any event this phase.
 */
export async function postModFeed(client: Client, db: Db, text: string): Promise<void> {
  const channelId = getModFeedChannelId(db);
  if (!channelId) return;
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (channel && 'isSendable' in channel && channel.type === ChannelType.GuildText) {
    await channel.send(text).catch(() => {});
  }
}
```

- [ ] **Step 2: Wire nickname sync into `setupGuild`**

In `src/discord/guildSetup.ts`, import `syncBotNickname` from `'./aiIdentity.js'` and call it near the top of `setupGuild` (after `const db = getDb(guild.id)`), best-effort:

```ts
  await syncBotNickname(guild, db);
```

- [ ] **Step 3: Build, lint, test**

Run: `npm run build && npm run lint && npm test`
Expected: clean and green. Manual: on startup the bot's nickname becomes "The Mesh" (or the configured name) in each guild.

- [ ] **Step 4: Commit**

```bash
git add src/discord/aiIdentity.ts src/discord/guildSetup.ts
git commit -m "feat(ai): bot self-nickname sync + footer + mod-feed seam"
```

---

### Task 3: `/gm config ai-name | mud-ai-name | mod-feed-channel`

**Files:**
- Modify: `src/commands/gm.ts`

**Interfaces:**
- Consumes: `setWorldAiName`, `setMudAiName`, `setModFeedChannelId` (config); `syncBotNickname` (aiIdentity).
- Produces: three new subcommands in the existing `/gm config` group; setting `ai-name` immediately re-syncs the bot's nickname.

Adapter task — verify via build/lint + suite green.

- [ ] **Step 1: Add the subcommands**

In the `/gm config` subcommand group builder, add:

```ts
        .addSubcommand((s) => s.setName('ai-name').setDescription("Set the bot's in-story AI name")
          .addStringOption((o) => o.setName('name').setDescription('AI name').setRequired(true)))
        .addSubcommand((s) => s.setName('mud-ai-name').setDescription('Set the reserved MUD voice name')
          .addStringOption((o) => o.setName('name').setDescription('MUD AI name').setRequired(true)))
        .addSubcommand((s) => s.setName('mod-feed-channel').setDescription('Set the private mod-feed channel')
          .addChannelOption((o) => o.setName('channel').setDescription('Mod-feed channel').setRequired(true)))
```

- [ ] **Step 2: Add the handlers**

In the `group === 'config'` branch, add:

```ts
      else if (sub === 'ai-name') {
        setWorldAiName(db, interaction.options.getString('name', true));
        if (interaction.guild) await syncBotNickname(interaction.guild, db);
        await interaction.editReply({ content: 'AI name set.' });
        return;
      }
      else if (sub === 'mud-ai-name') {
        setMudAiName(db, interaction.options.getString('name', true));
        await interaction.editReply({ content: 'MUD AI name set.' });
        return;
      }
      else if (sub === 'mod-feed-channel') {
        setModFeedChannelId(db, interaction.options.getChannel('channel', true).id);
        await interaction.editReply({ content: 'Mod-feed channel set.' });
        return;
      }
```

Add imports (merge into the existing config import block; import `syncBotNickname` from `'../discord/aiIdentity.js'`): `setWorldAiName, setMudAiName, setModFeedChannelId`.

- [ ] **Step 3: Build, lint, test**

Run: `npm run build && npm run lint && npm test`
Expected: clean and green. Confirm `/gm config` stays ≤ 25 subcommands and `/gm` stays ≤ 25 groups (unchanged group count). Manual: `/gm config ai-name name:Aletheia` renames the bot immediately.

- [ ] **Step 4: Commit**

```bash
git add src/commands/gm.ts
git commit -m "feat(ai): /gm config ai-name / mud-ai-name / mod-feed-channel"
```

---

### Task 4: AI footer on the bot's embeds

**Files:**
- Modify: `src/discord/weatherDisplay.ts`, `src/discord/errorReporter.ts`, `src/discord/characterSheet.ts`, plus the `characterEmbed` call sites (`src/commands/character.ts`, `src/discord/orientation.ts`)

**Interfaces:**
- Consumes: `aiFooter(db)` (aiIdentity).
- Produces: the weather, error, and character-sheet embeds carry the AI name as a footer.

Adapter task — verify via build/lint + suite green + manual.

- [ ] **Step 1: Weather embed** — in `src/discord/weatherDisplay.ts` `buildEmbed(db, ...)` (which already has `db`), add `.setFooter(aiFooter(db))` to the returned embed. Import `aiFooter` from `'./aiIdentity.js'`.

- [ ] **Step 2: Error embed** — in `src/discord/errorReporter.ts`, change `formatErrorEmbed(context, error)` to `formatErrorEmbed(context, error, aiName?: string)` and, when `aiName` is provided, add `.setFooter({ text: aiName })`. In `reportError(client, db, …)` (which has `db`), pass `getWorldAiName(db)` as the `aiName` argument. Import `getWorldAiName` from `'../db/repositories/config.js'`.

- [ ] **Step 3: Character embed** — in `src/discord/characterSheet.ts`, change `characterEmbed(sheet)` to `characterEmbed(sheet, aiName?: string)` and add `.setFooter({ text: aiName })` when provided. Update the call sites to pass the name (both have `db` in scope):
  - `src/commands/character.ts`: `characterEmbed(sheet, getWorldAiName(db))` (import `getWorldAiName`).
  - `src/discord/orientation.ts`: pass `getWorldAiName(db)` at its `characterEmbed(...)` call.

- [ ] **Step 4: Build, lint, test**

Run: `npm run build && npm run lint && npm test`
Expected: clean and green (existing tests unaffected — the footer is additive and the new params are optional). Manual: the weather pin, error reports, and `/character` sheet all show the AI name in the footer.

- [ ] **Step 5: Commit**

```bash
git add src/discord/weatherDisplay.ts src/discord/errorReporter.ts src/discord/characterSheet.ts src/commands/character.ts src/discord/orientation.ts
git commit -m "feat(ai): sign weather/error/character embeds with the AI name"
```

---

## Self-review (completed)

- **Spec coverage (§5):** rename now via `world_ai_name` (Task 1) applied as the bot's own nickname (Tasks 2,3) and an embed footer voice (Task 4); reserved `mud_ai_name` + `getVoiceName` seam (Task 1); anonymous watcher designed as a `mod_feed_channel_id` + `postModFeed` seam, **deferred/unwired** (Tasks 1,2). **No gaps.**
- **Best-effort discipline:** `syncBotNickname` and `postModFeed` swallow all Discord failures; registration/setup never breaks if the bot lacks Manage Nicknames.
- **Type consistency:** `getVoiceName`/`getWorldAiName` (Task 1) feed `syncBotNickname`/`aiFooter` (Task 2) and the footer callers (Task 4); `aiFooter(db)` returns the `{ text }` shape `EmbedBuilder.setFooter` expects.
- **Scoping decision:** plain-text flavor announcements (`*Vael arrives.*`) are left as ambient world narration (attributing each is high-churn, low-value); the AI voice lands on the nickname + structured embeds.
- **Deferred:** the watcher's event wiring (theft/apprehend/reports → mod-feed) is a future pass; the seam is present and documented.

## Verification (end of phase)

- `npm test` green; `npm run build` + `npm run lint` clean.
- Manual: the bot's nickname is the AI name on startup and after `/gm config ai-name`; the weather/error/character embeds show the AI footer; `getVoiceName(db,'mud')` falls back to the world name until `mud-ai-name` is set; the mod-feed helper no-ops with no channel configured.
