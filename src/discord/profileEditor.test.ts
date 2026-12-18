/** `/do` opens the /profile editor on its reply (2026-12-18). */
import type { ChatInputCommandInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { buildWorld } from '../ai/doEval/world.js';
import { editorAfterDo, editorTimeLeft, PROFILE_OPEN_MS } from './profileEditor.js';

const MIN = 60_000;

describe('editorTimeLeft', () => {
  it("10 minutes, less once the /do has waited; closes a minute before the 15-minute token ends", () => {
    expect(PROFILE_OPEN_MS).toBe(10 * MIN);
    expect(editorTimeLeft(0, 0)).toBe(10 * MIN);
    expect(editorTimeLeft(0, 4 * MIN)).toBe(10 * MIN);
    expect(editorTimeLeft(0, 5 * MIN)).toBe(9 * MIN);
    expect(editorTimeLeft(0, 14 * MIN)).toBe(0);
    expect(editorTimeLeft(0, 20 * MIN)).toBe(0);
  });
});

describe('editorAfterDo', () => {
  const interaction = (createdTimestamp: number) => ({ createdTimestamp, user: { id: 'kestrel' } }) as unknown as ChatInputCommandInteraction;

  it('opens the editor for the player, for the time left, only when the /do asked for it', async () => {
    const db = buildWorld();
    const open = vi.fn(async () => {});
    expect(await editorAfterDo(interaction(0), db, { profileEditor: true }, 5 * MIN, open)).toBe(true);
    expect(open).toHaveBeenCalledWith(expect.anything(), db, 'kestrel', 9 * MIN);
    expect(await editorAfterDo(interaction(0), db, {}, 0, open)).toBe(false);
    expect(await editorAfterDo(interaction(0), db, null, 0, open)).toBe(false);
    // No time left on the token: the reply's pointer to /profile stays.
    expect(await editorAfterDo(interaction(0), db, { profileEditor: true }, 14 * MIN, open)).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
  });
});
