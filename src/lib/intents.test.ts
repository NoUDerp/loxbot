import { GatewayIntentBits } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { gatewayIntents, loginWithFallback, messageCacheOptions, parseFlag, parseFlagDefaultOn } from './intents.js';

describe('gateway intents', () => {
  it('asks for guild messages but not their text while character posts are off (deletions need it, 2026-12-19)', () => {
    const intents = gatewayIntents(false);
    expect(intents).toEqual([GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessageReactions, GatewayIntentBits.GuildMessages]);
    expect(intents).not.toContain(GatewayIntentBits.MessageContent);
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
  it('keeps few messages, briefly — message events always arrive now (2026-12-19)', () => {
    const on = messageCacheOptions();
    expect(typeof on.makeCache).toBe('function');
    expect(on.sweepers?.messages).toEqual({ interval: 600, lifetime: 1800 });
  });
});

describe('parseFlagDefaultOn', () => {
  it('is on unless explicitly off (blank, unset and a compose placeholder are on)', () => {
    for (const v of [undefined, '', '  ', 'true', '1', 'yes', 'on', '${CHARACTER_POSTS}']) expect(parseFlagDefaultOn(v), String(v)).toBe(true);
    for (const v of ['false', 'FALSE', ' off ', '0', 'no', 'Off']) expect(parseFlagDefaultOn(v), v).toBe(false);
  });
});

describe('loginWithFallback', () => {
  const fakeClient = (fail: boolean) => {
    const c = { login: vi.fn(async () => { if (fail) throw new Error('Used disallowed intents'); return 'ok'; }), destroy: vi.fn(async () => {}) };
    return c;
  };

  it('logs in once with the message intents when Discord allows them', async () => {
    const built: boolean[] = [];
    const client = fakeClient(false);
    const out = await loginWithFallback(true, async (m) => { built.push(m); return client; }, 'tok', vi.fn());
    expect(out).toEqual({ client, messages: true });
    expect(built).toEqual([true]);
    expect(client.login).toHaveBeenCalledWith('tok');
  });

  it('when the login with message intents fails, starts without them and says why', async () => {
    const refused = fakeClient(true);
    const plain = fakeClient(false);
    const log = vi.fn();
    const built: boolean[] = [];
    const out = await loginWithFallback(true, async (m) => { built.push(m); return m ? refused : plain; }, 'tok', log);
    expect(built).toEqual([true, false]);
    expect(refused.destroy).toHaveBeenCalled();
    expect(out).toEqual({ client: plain, messages: false });
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]![0])).toMatch(/refused the Message Content intent/);
  });

  it("falls back on any failed login, but advises on the intent only when that's what Discord refused", async () => {
    const log = vi.fn();
    const other = { login: vi.fn(async () => { throw new Error('getaddrinfo EAI_AGAIN discord.com'); }), destroy: vi.fn(async () => {}) };
    const plain = fakeClient(false);
    const out = await loginWithFallback(true, async (m) => (m ? other : plain), 't', log);
    expect(out).toEqual({ client: plain, messages: false });
    expect(String(log.mock.calls[0]![0])).not.toMatch(/Message Content/);
    expect(log.mock.calls[0]![1]).toBeInstanceOf(Error);
  });

  it('a second failure is thrown, as is any failure without the message intents', async () => {
    await expect(loginWithFallback(true, async () => fakeClient(true), 't', vi.fn())).rejects.toThrow('disallowed');
    const built: boolean[] = [];
    await expect(loginWithFallback(false, async (m) => { built.push(m); return fakeClient(true); }, 't', vi.fn())).rejects.toThrow();
    expect(built).toEqual([false]);
  });

  it('a client that fails to tear down does not stop the fallback', async () => {
    const refused = { login: vi.fn(async () => { throw new Error('no'); }), destroy: vi.fn(async () => { throw new Error('boom'); }) };
    const plain = fakeClient(false);
    const out = await loginWithFallback(true, async (m) => (m ? refused : plain), 't', vi.fn());
    expect(out.messages).toBe(false);
  });
});
