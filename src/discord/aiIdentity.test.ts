import Database from 'better-sqlite3';
import { ChannelType, PermissionFlagsBits, type Client } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { getBotName, setBotName, setModFeedChannelId, setSafetyAiName, setWorldAiName } from '../db/repositories/config.js';
import { createPlayer } from '../db/repositories/players.js';
import { setNarrationEnabled, setSceneLineCount } from '../ai/narration.js';
import { newestSceneRows } from '../db/repositories/sceneLines.js';
const folds: string[] = [];
vi.mock('../ai/storyFold.js', () => ({ foldLater: (_db: unknown, channelId: string) => { folds.push(channelId); } }));
import { aiWrittenMessage, botName, canEmbed, feedWhere, feedWho, formatModFeed, NARRATION_COLOR, narrationMessage, postModFeed, sendNarration, sendQuietLine, signAsAI, syncBotNickname } from './aiIdentity.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}

describe('signAsAI', () => {
  it('prefixes the message with the world AI name', () => {
    const db = freshDb();
    expect(signAsAI(db, '*Vael arrives.*')).toBe('**The Curious** · *Vael arrives.*');
    setWorldAiName(db, 'Aletheia');
    expect(signAsAI(db, 'hello')).toBe('**Aletheia** · hello');
  });
});

describe('aiWrittenMessage', () => {
  it('signs the text and tells Discord to ping nobody', () => {
    const msg = aiWrittenMessage(freshDb(), '*@everyone <@123> arrives.*');
    expect(msg.content).toBe('**The Curious** · *@everyone <@123> arrives.*');
    expect(msg.allowedMentions).toEqual({ parse: [] });
  });
});

describe('narrationMessage — narration as a card (2026-12-17)', () => {
  it("puts the line in a coloured card under the narrator's name, and pings nobody", () => {
    const db = freshDb();
    setWorldAiName(db, 'Aletheia');
    expect(narrationMessage(db, '*Vael arrives.*')).toEqual({
      embeds: [{ color: NARRATION_COLOR, description: '*Vael arrives.*' }],
      allowedMentions: { parse: [] },
    });
  });

  it('shows the text as it is: no line of it moves to a footer (since 2026-12-21)', () => {
    const msg = narrationMessage(freshDb(), 'Vael bests the Gravewolf.\n-# Victory · 2 hide');
    expect(msg.embeds[0]).toEqual({ color: NARRATION_COLOR, description: 'Vael bests the Gravewolf.\n-# Victory · 2 hide' });
  });

  it('falls back to the signed line where the bot may not embed links', () => {
    const db = freshDb();
    expect(narrationMessage(db, '*Vael arrives.*', false)).toEqual(aiWrittenMessage(db, '*Vael arrives.*'));
  });
});

describe('sendQuietLine (2026-12-19): a visible act in small text', () => {
  it('sends the line in small text, unsigned and pinging nobody, and keeps no scene line', async () => {
    const db = freshDb();
    const send = vi.fn(async () => ({ id: 'm1', channelId: 'c1' }));
    expect(await sendQuietLine({ send }, '*Vael looks around.*')).toEqual({ id: 'm1', channelId: 'c1' });
    expect(send).toHaveBeenCalledWith({ content: '-# *Vael looks around.*', allowedMentions: { parse: [] } });
    expect(newestSceneRows(db, 'c1', 8).map((r) => r.text)).toEqual([]);
  });

  it('a line of several lines stays small on each; nothing sent is null, never a throw', async () => {
    const send = vi.fn(async () => ({ id: 'm1' }));
    await sendQuietLine({ send }, 'a\nb');
    expect(send).toHaveBeenCalledWith({ content: '-# a\n-# b', allowedMentions: { parse: [] } });
    expect(await sendQuietLine({ send: vi.fn(async () => { throw new Error('Missing Access'); }) }, 'x')).toBeNull();
  });
});

describe('sendNarration records the scene so far (2026-12-19)', () => {
  const lines = (db: ReturnType<typeof freshDb>, channel = 'c1') => newestSceneRows(db, channel, 8).map((r) => r.text);

  it('records a sent line under the channel it went to, without italics', async () => {
    const db = freshDb();
    const ch = { send: vi.fn(async () => ({ id: 'm1', channelId: 'c1' })) };
    await sendNarration(ch, db, '*Vael bests the Gravewolf.*');
    await sendNarration({ send: vi.fn(async () => ({ id: 'm2', channelId: 'c1' })) }, db, 'Vael arrives.');
    expect(lines(db)).toEqual(['Vael bests the Gravewolf.', 'Vael arrives.']);
    expect(lines(db, 'c2')).toEqual([]);
  });

  it('asks for a fold after each recorded line, never when nothing was recorded (story memory, 2026-12-27)', async () => {
    const db = freshDb();
    folds.length = 0;
    await sendNarration({ send: vi.fn(async () => ({ id: 'f1', channelId: 'c9' })) }, db, 'Vael arrives.');
    setSceneLineCount(db, 0);
    await sendNarration({ send: vi.fn(async () => ({ id: 'f2', channelId: 'c9' })) }, db, 'Vael leaves.');
    expect(folds).toEqual(['c9']);
  });

  it('records the signed line when the card was refused, and nothing when nothing was sent', async () => {
    const db = freshDb();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refuses = { send: vi.fn(async (o: { embeds?: unknown }) => { if (o.embeds) throw new Error('Invalid Form Body'); return { id: 'm2', channelId: 'c1' }; }) };
    await sendNarration(refuses, db, '*Vael arrives.*');
    await sendNarration({ send: vi.fn(async () => { throw new Error('Missing Access'); }) }, db, '*Vael leaves.*');
    expect(lines(db)).toEqual(['Vael arrives.']);
  });

  it('records nothing with the setting at 0 or narration off', async () => {
    const db = freshDb();
    const ch = () => ({ send: vi.fn(async () => ({ id: `m${Math.random()}`, channelId: 'c1' })) });
    setSceneLineCount(db, 0);
    await sendNarration(ch(), db, 'one');
    setSceneLineCount(db, 5);
    setNarrationEnabled(db, false);
    await sendNarration(ch(), db, 'two');
    expect(lines(db)).toEqual([]);
  });
});

describe('sendNarration', () => {
  it('sends the card; if Discord turns it down, the signed line instead (review, 2026-12-17)', async () => {
    const db = freshDb();
    const ok = { send: vi.fn(async (o: unknown) => ({ id: 'm1', o })) };
    expect(await sendNarration(ok, db, '*Vael arrives.*')).toMatchObject({ id: 'm1' });
    expect(ok.send).toHaveBeenCalledWith(narrationMessage(db, '*Vael arrives.*'));

    const refuses = { send: vi.fn(async (o: { embeds?: unknown }) => { if (o.embeds) throw new Error('Invalid Form Body'); return { id: 'm2' }; }) };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await sendNarration(refuses, db, '*Vael arrives.*')).toEqual({ id: 'm2' });
    expect(refuses.send).toHaveBeenLastCalledWith(aiWrittenMessage(db, '*Vael arrives.*'));

    const fails = { send: vi.fn(async () => { throw new Error('Missing Access'); }) };
    expect(await sendNarration(fails, db, 'x')).toBeNull();
  });

  it('sends the signed line straight away where the bot may not embed links', async () => {
    const db = freshDb();
    const me = { id: 'bot' };
    const ch = { guild: { members: { me } }, permissionsFor: () => ({ has: () => false }), send: vi.fn(async () => ({ id: 'm3' })) };
    await sendNarration(ch, db, '*Vael arrives.*');
    expect(ch.send).toHaveBeenCalledTimes(1);
    expect(ch.send).toHaveBeenCalledWith(aiWrittenMessage(db, '*Vael arrives.*'));
  });

  it("carries no narrator's name: the bar marks it, and the bot posting it bears the name", () => {
    const db = freshDb();
    setWorldAiName(db, 'N'.repeat(300));
    const msg = narrationMessage(db, 'Vael arrives.') as { embeds: Record<string, unknown>[] };
    expect(msg.embeds[0]).toEqual({ color: NARRATION_COLOR, description: 'Vael arrives.' });
  });
});

describe('canEmbed', () => {
  const me = { id: 'bot' };
  const channel = (allowed: boolean | null) => ({
    guild: { members: { me } },
    permissionsFor: (m: unknown) => (m === me && allowed !== null ? { has: (bit: bigint) => bit === PermissionFlagsBits.EmbedLinks && allowed } : null),
  });
  it("is the bot's Embed Links permission in the channel; unknown counts as yes", () => {
    expect(canEmbed(channel(true))).toBe(true);
    expect(canEmbed(channel(false))).toBe(false);
    expect(canEmbed(channel(null))).toBe(true);
    expect(canEmbed({})).toBe(true);
    expect(canEmbed({ guild: { members: { me: null } }, permissionsFor: () => null })).toBe(true);
  });
});

describe('mod-feed formatting', () => {
  it('signs feed lines as The Safety, independent of the world voice', () => {
    const db = freshDb();
    setWorldAiName(db, 'Aletheia');
    expect(formatModFeed(db, 'Theft')).toBe('**The Safety** · Theft');
    setSafetyAiName(db, 'Warden');
    expect(formatModFeed(db, 'Theft')).toBe('**Warden** · Theft');
  });

  it('names a registered character with a mention, and falls back to the bare mention', () => {
    const db = freshDb();
    createPlayer(db, { userId: '42', characterName: 'Vael', species: 's', locationId: 'L1', now: 1 });
    expect(feedWho(db, '42')).toBe('Vael (<@42>)');
    expect(feedWho(db, '99')).toBe('<@99>');
  });

  it('links a location channel, or adds nothing without one', () => {
    expect(feedWhere('123')).toBe(' at <#123>');
    expect(feedWhere(null)).toBe('');
    expect(feedWhere(undefined)).toBe('');
  });
});

describe('postModFeed', () => {
  function fakeClient() {
    const sent: unknown[] = [];
    const fetched: string[] = [];
    const channel = { type: ChannelType.GuildText, send: async (o: unknown) => { sent.push(o); } };
    const client = { channels: { fetch: async (id: string) => { fetched.push(id); return channel; } } } as unknown as Client;
    return { client, sent, fetched };
  }

  it('does nothing until a mod-feed channel is configured', async () => {
    const { client, sent, fetched } = fakeClient();
    await postModFeed(client, freshDb(), 'Theft');
    expect(fetched).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('posts the signed line to the configured channel without pinging anyone', async () => {
    const db = freshDb();
    setModFeedChannelId(db, 'feed');
    const { client, sent, fetched } = fakeClient();
    await postModFeed(client, db, 'Theft by <@1>');
    expect(fetched).toEqual(['feed']);
    expect(sent).toEqual([{ content: '**The Safety** · Theft by <@1>', allowedMentions: { parse: [] } }]);
  });
});

describe("the bot's own name, apart from the narrator's (2026-12-17)", () => {
  // The user: rename the bot "Roleplay" instead of "The Curious"; the narrator stays The Curious in the story.
  const guild = (nickname: string | null, fail = false) => {
    const me = { nickname, setNickname: vi.fn(async (n: string) => { if (fail) throw new Error('Missing Permissions'); me.nickname = n; }) };
    return { g: { id: 'g1', members: { fetchMe: async () => me } } as never, me };
  };

  it("wears the narrator's name until a GM gives it its own, and goes back when that's cleared", async () => {
    const db = freshDb();
    expect(botName(db)).toBe('The Curious');
    const { g, me } = guild(null);
    expect(await syncBotNickname(g, db)).toBe(true);
    expect(me.nickname).toBe('The Curious');
    setBotName(db, 'Roleplay');
    expect(getBotName(db)).toBe('Roleplay');
    expect(await syncBotNickname(g, db)).toBe(true);
    expect(me.nickname).toBe('Roleplay');
    // Renaming the narrator leaves the bot's own name alone; the narrator's signature follows the narrator.
    setWorldAiName(db, 'Aletheia');
    await syncBotNickname(g, db);
    expect(me.nickname).toBe('Roleplay');
    expect(signAsAI(db, 'hi')).toBe('**Aletheia** · hi');
    setBotName(db, null);
    expect(getBotName(db)).toBeUndefined();
    await syncBotNickname(g, db);
    expect(me.nickname).toBe('Aletheia');
  });

  it("doesn't rename itself when the name is already right, and says when Discord refused", async () => {
    const db = freshDb();
    setBotName(db, 'Roleplay');
    const same = guild('Roleplay');
    expect(await syncBotNickname(same.g, db)).toBe(true);
    expect(same.me.setNickname).not.toHaveBeenCalled();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await syncBotNickname(guild(null, true).g, db)).toBe(false);
  });
});

describe('sendNarration with a ping (2026-12-21)', () => {
  it('the card: the mention above it, and only that user may be pinged', async () => {
    const db = freshDb();
    const send = vi.fn(async (...args: unknown[]) => ({ args, id: 'm1', channelId: 'c1' }));
    await sendNarration({ send }, db, 'Kestrel gives Ore to Vael.', { ping: 'u2' });
    const sent = send.mock.calls[0][0] as { content: string; allowedMentions: unknown; embeds: unknown[] };
    expect(sent.content).toBe('<@u2>');
    expect(sent.allowedMentions).toEqual({ users: ['u2'] });
    expect(sent.embeds).toHaveLength(1);
  });

  it('the signed line when the card is refused: the mention first, the same allowance', async () => {
    const db = freshDb();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const send = vi.fn(async (o: { embeds?: unknown }) => { if (o.embeds) throw new Error('Invalid Form Body'); return { id: 'm2', channelId: 'c1' }; });
    await sendNarration({ send }, db, 'Kestrel gives Ore to Vael.', { ping: 'u2' });
    expect(send).toHaveBeenLastCalledWith({ content: `<@u2> ${signAsAI(db, 'Kestrel gives Ore to Vael.')}`, allowedMentions: { users: ['u2'] } });
  });

  it('no ping: nobody may be pinged, and no mention', async () => {
    const db = freshDb();
    const send = vi.fn(async (...args: unknown[]) => ({ args, id: 'm1', channelId: 'c1' }));
    await sendNarration({ send }, db, 'Kestrel waves.');
    const sent = send.mock.calls[0][0] as { content?: string; allowedMentions: unknown };
    expect(sent.content).toBeUndefined();
    expect(sent.allowedMentions).toEqual({ parse: [] });
  });
});

describe('what changed, in bold on top (2026-12-21)', () => {
  const lines = (db: ReturnType<typeof freshDb>) => newestSceneRows(db, 'c1', 8).map((r) => r.text);
  const S = '🎁 Kestrel → Vael · 2× Ration Bar';

  it('a story with a summary: the summary first, in bold, the story below; the story alone is kept for the narrator', async () => {
    const db = freshDb();
    const ch = { send: vi.fn(async () => ({ id: 'm1', channelId: 'c1' })) };
    await sendNarration(ch, db, '*Kestrel presses the bars into Vael\'s hands.*', { summary: S });
    expect(ch.send).toHaveBeenCalledWith(narrationMessage(db, `**${S}**\n*Kestrel presses the bars into Vael's hands.*`));
    expect(lines(db)).toEqual(["Kestrel presses the bars into Vael's hands."]);
  });

  it('the plain line standing in for a story goes under it the same way, so a post always has its sentence', async () => {
    const db = freshDb();
    const ch = { send: vi.fn(async () => ({ id: 'm1', channelId: 'c1' })) };
    await sendNarration(ch, db, '*Kestrel gives 2× Ration Bar to Vael.*', { summary: S });
    expect(ch.send).toHaveBeenCalledWith(narrationMessage(db, `**${S}**\n*Kestrel gives 2× Ration Bar to Vael.*`));
    expect(lines(db)).toEqual(['Kestrel gives 2× Ration Bar to Vael.']);
  });

  it('the same in the signed line, where the bot may not embed links; a ping still comes first', async () => {
    const db = freshDb();
    const ch = { guild: { members: { me: { id: 'bot' } } }, permissionsFor: () => ({ has: () => false }), send: vi.fn(async () => ({ id: 'm3' })) };
    await sendNarration(ch, db, '*story*', { summary: S, ping: 'u-vael' });
    expect(ch.send).toHaveBeenCalledWith({ content: `<@u-vael> **The Curious** · **${S}**\n*story*`, allowedMentions: { users: ['u-vael'] } });
  });

  it('no summary: exactly as before', async () => {
    const db = freshDb();
    const ch = { send: vi.fn(async () => ({ id: 'm1', channelId: 'c1' })) };
    await sendNarration(ch, db, '*Vael arrives.*', {});
    expect(ch.send).toHaveBeenCalledWith(narrationMessage(db, '*Vael arrives.*'));
  });
});

describe('a card that pings several (2026-12-28)', () => {
  it('mentions each above the card, and only they may be pinged', async () => {
    const db = freshDb();
    const send = vi.fn(async () => ({ id: 'p1', channelId: 'c1' }));
    await sendNarration({ send }, db, '*Kes accuses Vael.*', { ping: ['u-kes', 'u-vael'], summary: '⚖️ Kes accuses Vael · Vael is now wanted' });
    expect(send).toHaveBeenCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: '**⚖️ Kes accuses Vael · Vael is now wanted**\n*Kes accuses Vael.*' }],
      allowedMentions: { users: ['u-kes', 'u-vael'] },
      content: '<@u-kes> <@u-vael>',
    });
  });

  it("without Embed Links, the signed line mentions each first, and only they may be pinged (review minor)", async () => {
    const db = freshDb();
    const send = vi.fn(async () => ({ id: 'p2', channelId: 'c1' }));
    const noEmbeds = { send, guild: { members: { me: {} } }, permissionsFor: () => ({ has: () => false }) };
    await sendNarration(noEmbeds, db, '*Kes accuses Vael.*', { ping: ['u-kes', 'u-vael'], summary: 'S' });
    expect(send).toHaveBeenCalledWith({ content: '<@u-kes> <@u-vael> **The Curious** · **S**\n*Kes accuses Vael.*', allowedMentions: { users: ['u-kes', 'u-vael'] } });
  });

  it('narrationPayload is the same card, for a sender that is not a channel', async () => {
    const { narrationPayload } = await import('./aiIdentity.js');
    expect(narrationPayload(freshDb(), '*Kes accuses Vael.*', { ping: ['u-kes'], summary: 'S' })).toEqual({
      embeds: [{ color: NARRATION_COLOR, description: '**S**\n*Kes accuses Vael.*' }],
      allowedMentions: { users: ['u-kes'] },
      content: '<@u-kes>',
    });
  });
});
