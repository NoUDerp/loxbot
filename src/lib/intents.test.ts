import { GatewayIntentBits } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { gatewayIntents, messageCacheOptions, parseFlag } from './intents.js';

describe('gateway intents', () => {
  it('asks for no message intents while character posts are off', () => {
    const intents = gatewayIntents(false);
    expect(intents).toEqual([GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessageReactions]);
  });

  it('adds guild messages and the privileged message content intent when on', () => {
    const intents = gatewayIntents(true);
    expect(intents).toContain(GatewayIntentBits.GuildMessages);
    expect(intents).toContain(GatewayIntentBits.MessageContent);
    expect(intents).toContain(GatewayIntentBits.Guilds);
  });
});

describe('parseFlag', () => {
  it('is on only for an explicit true', () => {
    for (const v of ['true', 'TRUE', ' true ', '1', 'yes', 'on']) expect(parseFlag(v), v).toBe(true);
    for (const v of [undefined, '', 'false', '0', 'no', 'off', '${CHARACTER_POSTS}', 'maybe']) expect(parseFlag(v), String(v)).toBe(false);
  });
});

describe('messageCacheOptions', () => {
  it("changes nothing with posts off; with them on, keeps few messages, briefly", () => {
    expect(messageCacheOptions(false)).toEqual({});
    const on = messageCacheOptions(true);
    expect(typeof on.makeCache).toBe('function');
    expect(on.sweepers?.messages).toEqual({ interval: 600, lifetime: 1800 });
  });
});
