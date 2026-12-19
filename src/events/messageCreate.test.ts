import { GatewayIntentBits } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';

const handled: unknown[] = [];
vi.mock('../discord/characterPostFlow.js', () => ({ handleCharacterPost: vi.fn(async (m: unknown) => { handled.push(m); return 'left as typed'; }) }));
vi.mock('../lib/env.js', () => ({ env: { CHARACTER_POSTS: true } }));
const { default: messageCreate } = await import('./messageCreate.js');

const message = (content: boolean) => ({
  client: { options: { intents: { has: (bit: GatewayIntentBits) => bit !== GatewayIntentBits.MessageContent || content } } },
});

describe('messageCreate (2026-12-19: Guild Messages is always asked for, for deletions)', () => {
  it('hands a message to character posts only when the bot can read its text', async () => {
    await messageCreate.execute(message(false));
    expect(handled).toHaveLength(0);
    await messageCreate.execute(message(true));
    expect(handled).toHaveLength(1);
  });
});
