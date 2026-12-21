import type { ChatInputCommandInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../discord/reactionPrompt.js', () => ({
  askChoice: vi.fn(async () => 1),
  askYesNo: vi.fn(async () => true),
}));
const { askChoice, askYesNo } = await import('../discord/reactionPrompt.js');
const { doAskFor } = await import('./do.js');

describe("/do's questions (2026-12-21)", () => {
  it('are private, and pass on the stop a newer /do sends', async () => {
    const interaction = {} as ChatInputCommandInteraction;
    const stop = new AbortController();
    const ask = doAskFor(interaction);
    expect(await ask.choice('Take what?', ['Lamp', 'Ore'], stop.signal)).toBe(1);
    expect(askChoice).toHaveBeenCalledWith(interaction, 'Take what?', [{ label: 'Lamp', value: 0 }, { label: 'Ore', value: 1 }], { private: true, signal: stop.signal });
    expect(await ask.yesNo('Give 20 credits to Vael?', stop.signal)).toBe(true);
    expect(askYesNo).toHaveBeenCalledWith(interaction, 'Give 20 credits to Vael?', { private: true, signal: stop.signal });
  });
});
