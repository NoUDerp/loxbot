import Database from 'better-sqlite3';
import { ChannelType, type Client } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setModFeedChannelId, setSafetyAiName, setWorldAiName } from '../db/repositories/config.js';
import { createPlayer } from '../db/repositories/players.js';
import { aiWrittenMessage, feedWhere, feedWho, formatModFeed, postModFeed, signAsAI } from './aiIdentity.js';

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
