import { ComponentType, EmbedBuilder, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { DO_RETRY_ID, DO_RETRY_ROUNDS, DO_RETRY_WINDOW_MS, runDoWithRetry } from './doRetry.js';
import type { DoOutcome } from './doFlow.js';

const WAIT = 'Give it a moment — you can act again in 9s.';
const TEMPLATES_PROFILE = 'To change your character, use `/profile`.';

/** A fake /do reply: each press is answered from `presses` (null = no press before the window ends). */
function fake(presses: (null | 'press' | 'press, update fails')[], deleteFails = false, commandName = 'do') {
  let deleted = 0;
  const shown: { content: string; button: { label: string; custom_id: string; disabled?: boolean } | null }[] = [];
  const updates: string[] = [];
  const waits: { time: number; filterOk: boolean; filterOther: boolean }[] = [];
  const message = {
    awaitMessageComponent: vi.fn(async (o: { time: number; componentType: ComponentType; filter: (i: { user: { id: string }; customId: string }) => boolean }) => {
      expect(o.componentType).toBe(ComponentType.Button);
      waits.push({ time: o.time, filterOk: o.filter({ user: { id: 'u1' }, customId: DO_RETRY_ID }), filterOther: o.filter({ user: { id: 'u2' }, customId: DO_RETRY_ID }) });
      const next = presses.shift();
      if (!next) throw new Error('time');
      return {
        update: vi.fn(async (u: { content: string; components: unknown[] }) => {
          if (next === 'press, update fails') throw new Error('Unknown interaction');
          expect(u.components).toEqual([]);
          updates.push(u.content);
        }),
      };
    }),
  };
  const interaction = {
    commandName,
    user: { id: 'u1' },
    editReply: vi.fn(async (r: { content: string; components: { toJSON(): { components: { label: string; custom_id: string; disabled?: boolean }[] } }[] }) => {
      shown.push({ content: r.content, button: r.components[0]?.toJSON().components[0] ?? null });
      return message;
    }),
    deleteReply: vi.fn(async () => { if (deleteFails) throw new Error('Unknown Message'); deleted++; }),
  };
  return { interaction: interaction as unknown as ChatInputCommandInteraction, shown, updates, waits, deleted: () => deleted };
}

function clock(start: number) {
  let t = start;
  const slept: number[] = [];
  return { now: () => t, sleep: async (ms: number) => { slept.push(ms); t += ms; }, slept, advance: (ms: number) => { t += ms; } };
}

describe('runDoWithRetry — Try again after the per-player wait (2026-12-17)', () => {
  it("the press is answered before the retried /do starts, so that run's private questions can use the reply", async () => {
    const { interaction, updates } = fake(['press']);
    const seen: string[] = [];
    const outcomes: DoOutcome[] = [{ reply: WAIT, retryAt: 0 }, { reply: 'Done.' }];
    const attempt = vi.fn(async () => {
      seen.push(`attempt after ${updates.length} update(s)`);
      if (seen.length === 2) await interaction.editReply({ content: 'Steal from whom?', components: [] }); // a question, as askChoice asks it
      return outcomes.shift()!;
    });
    await runDoWithRetry(interaction, 'lift a purse', attempt, clock(0));
    expect(seen).toEqual(['attempt after 0 update(s)', 'attempt after 1 update(s)']);
  });

  it('an empty reply (roleplay: the posted line says it all) removes the reply instead of saying "Done." (2026-12-17)', async () => {
    const { interaction, shown, deleted } = fake([]);
    await runDoWithRetry(interaction, 'wave at vael', async () => ({ reply: '' }), clock(0));
    expect(deleted()).toBe(1);
    expect(shown).toEqual([]);
    // After Try again too: the "Trying again…" line goes.
    const again = fake(['press']);
    const outcomes: DoOutcome[] = [{ reply: WAIT, retryAt: 0 }, { reply: '' }];
    await runDoWithRetry(again.interaction, 'wave at vael', async () => outcomes.shift()!, clock(0));
    expect(again.deleted()).toBe(1);
    // If it can't be removed, it doesn't stay on "thinking…".
    const stuck = fake([], true);
    await runDoWithRetry(stuck.interaction, 'wave at vael', async () => ({ reply: '' }), clock(0));
    expect(stuck.shown).toEqual([{ content: 'Posted.', button: null }]);
  });

  it('a look card with no words (an unnoticed look) is shown, not removed (2026-12-17)', async () => {
    const { interaction, shown, deleted } = fake([]);
    const embed = new EmbedBuilder().setTitle('Vael');
    await runDoWithRetry(interaction, 'look vael over', async () => ({ reply: '', embeds: [embed] }), clock(0));
    expect(deleted()).toBe(0);
    expect(shown).toEqual([{ content: '', button: null }]);
    const edit = (interaction.editReply as unknown as { mock: { calls: [{ embeds?: EmbedBuilder[] }][] } }).mock.calls[0]![0];
    expect(edit.embeds).toEqual([embed]);
    // A reply without a card clears any embed.
    const plain = fake([]);
    await runDoWithRetry(plain.interaction, 'lift the shard', async () => ({ reply: 'You lift Data Shard.' }), clock(0));
    expect((plain.interaction.editReply as unknown as { mock: { calls: [{ embeds?: unknown[] }][] } }).mock.calls[0]![0].embeds).toEqual([]);
  });

  it('a long map (2026-12-18): the rest comes as private follow-ups that ping no one, as /map sends it', async () => {
    const { interaction, shown } = fake([]);
    const followUp = vi.fn(async () => ({}));
    (interaction as unknown as { followUp: typeof followUp }).followUp = followUp;
    await runDoWithRetry(interaction, 'show my map', async () => ({ reply: 'part 1', more: ['part 2', 'part 3'] }), clock(0));
    expect(shown).toEqual([{ content: 'part 1', button: null }]);
    expect(followUp.mock.calls).toEqual([
      [{ content: 'part 2', flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }],
      [{ content: 'part 3', flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }],
    ]);
    // None: no follow-up.
    const plain = fake([]);
    const none = vi.fn(async () => ({}));
    (plain.interaction as unknown as { followUp: typeof none }).followUp = none;
    await runDoWithRetry(plain.interaction, 'look', async () => ({ reply: 'Here.' }), clock(0));
    expect(none).not.toHaveBeenCalled();
  });

  it('returns the outcome shown (so the command can open the profile editor), or null when none ran (2026-12-18)', async () => {
    const shown = { reply: TEMPLATES_PROFILE, profileEditor: true as const };
    expect(await runDoWithRetry(fake([]).interaction, 'change my bio', async () => shown, clock(0))).toBe(shown);
    // The wait and no press: nothing ran.
    expect(await runDoWithRetry(fake([null]).interaction, 'change my bio', async () => ({ reply: WAIT, retryAt: 9000 }), clock(0))).toBeNull();
    // The wait past the limit: nothing ran.
    const presses = Array.from({ length: DO_RETRY_ROUNDS }, () => 'press' as const);
    expect(await runDoWithRetry(fake(presses).interaction, 'change my bio', async () => ({ reply: WAIT, retryAt: 0 }), clock(0))).toBeNull();
  });

  it('a reply that is not the wait is shown as it is, with no button', async () => {
    const { interaction, shown } = fake([]);
    const attempt = vi.fn(async (): Promise<DoOutcome> => ({ reply: 'You lift Data Shard.' }));
    await runDoWithRetry(interaction, 'lift the shard', attempt, clock(0));
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(shown).toEqual([{ content: 'You lift Data Shard.', button: null }]);
  });

  it('the wait shows a Try again button with the text; an early press waits out the rest, then sends the same /do', async () => {
    const { interaction, shown, updates, waits } = fake(['press']);
    const c = clock(1000);
    const outcomes: DoOutcome[] = [{ reply: WAIT, retryAt: 10_000 }, { reply: 'Dropped 2× Ferrite Ore.' }];
    const attempt = vi.fn(async () => outcomes.shift()!);
    await runDoWithRetry(interaction, 'drop two ore', attempt, c);
    expect(shown[0]).toEqual({
      content: `${WAIT} **Try again** sends it as soon as you can:\n> drop two ore`,
      button: expect.objectContaining({ label: 'Try again', custom_id: DO_RETRY_ID }),
    });
    expect(shown[0].button?.disabled).toBeFalsy();
    expect(waits).toEqual([{ time: DO_RETRY_WINDOW_MS, filterOk: true, filterOther: false }]);
    expect(updates).toEqual(['Trying again in 9s…']);
    expect(c.slept).toEqual([9_000 + 250]);
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(shown[1]).toEqual({ content: 'Dropped 2× Ferrite Ore.', button: null });
  });

  it('a press after the wait is over sends at once', async () => {
    const { interaction, updates } = fake(['press']);
    const c = clock(1000);
    const outcomes: DoOutcome[] = [{ reply: WAIT, retryAt: 10_000 }, { reply: 'Done.' }];
    const attempt = vi.fn(async () => { c.advance(20_000); return outcomes.shift()!; });
    await runDoWithRetry(interaction, 'drop two ore', attempt, c);
    expect(updates).toEqual(['Trying again…']);
    expect(c.slept).toEqual([]);
  });

  it('no press: the button goes, and nothing is sent', async () => {
    const { interaction, shown } = fake([null]);
    const attempt = vi.fn(async (): Promise<DoOutcome> => ({ reply: WAIT, retryAt: 10_000 }));
    await runDoWithRetry(interaction, 'drop two ore', attempt, clock(0));
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(shown.at(-1)).toEqual({ content: "Not sent. Use `/do` again when you're ready.\n> drop two ore", button: null });
  });

  it('an /i with no press says to use /i again (2026-12-21; /me before)', async () => {
    const { interaction, shown } = fake([null], false, 'i');
    const attempt = vi.fn(async (): Promise<DoOutcome> => ({ reply: WAIT, retryAt: 10_000 }));
    await runDoWithRetry(interaction, 'drop two ore', attempt, clock(0));
    expect(shown.at(-1)).toEqual({ content: "Not sent. Use `/i` again when you're ready.\n> drop two ore", button: null });
  });

  it('a second wait offers the button again, up to a limit; then the wait is shown with the words and no button', async () => {
    const { interaction, shown } = fake(Array(DO_RETRY_ROUNDS + 1).fill('press'));
    const attempt = vi.fn(async (): Promise<DoOutcome> => ({ reply: WAIT, retryAt: 0 }));
    await runDoWithRetry(interaction, 'drop two ore', attempt, clock(0));
    expect(attempt).toHaveBeenCalledTimes(DO_RETRY_ROUNDS + 1);
    expect(shown.filter((s) => s.button)).toHaveLength(DO_RETRY_ROUNDS);
    expect(shown.at(-1)).toEqual({ content: `${WAIT}\n> drop two ore`, button: null });
  });

  it('says when it will send by the wait itself, not the small margin added to it', async () => {
    const { interaction, updates } = fake(['press']);
    const c = clock(1000);
    const outcomes: DoOutcome[] = [{ reply: WAIT, retryAt: 10_000 }, { reply: 'Done.' }];
    await runDoWithRetry(interaction, 'x', vi.fn(async () => outcomes.shift()!), c);
    expect(updates).toEqual(['Trying again in 9s…']);
  });

  it('if answering the press fails, the reply still shows it is trying again, with the button gone (review)', async () => {
    const { interaction, shown } = fake(['press, update fails']);
    const outcomes: DoOutcome[] = [{ reply: WAIT, retryAt: 0 }, { reply: 'Done.' }];
    await runDoWithRetry(interaction, 'x', vi.fn(async () => outcomes.shift()!), clock(0));
    expect(shown.map((x) => [x.content.split(' **')[0], !!x.button])).toEqual([[WAIT, true], ['Trying again…', false], ['Done.', false]]);
  });

  it('an error in a retried /do is shown in the reply, not left on "Trying again…" (review)', async () => {
    const { interaction, shown } = fake(['press']);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let n = 0;
    const attempt = vi.fn(async (): Promise<DoOutcome> => {
      if (n++ === 0) return { reply: WAIT, retryAt: 0 };
      throw new Error('discord down');
    });
    await runDoWithRetry(interaction, 'x', attempt, clock(0));
    expect(shown.at(-1)).toEqual({ content: 'Something went wrong running that command.', button: null });
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });

  it('the first attempt still throws to the command handler, as before', async () => {
    const { interaction } = fake([]);
    await expect(runDoWithRetry(interaction, 'x', async () => { throw new Error('boom'); }, clock(0))).rejects.toThrow('boom');
  });
});
