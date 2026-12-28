import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setBotName, setCharacterPostsEnabled, setWorldAiName } from '../db/repositories/config.js';
import { retireLocation, upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, getPlayer, retirePlayer, setPlayerLocation, setPostAsCharacter } from '../db/repositories/players.js';
import { createRoom } from '../db/repositories/rooms.js';
import { addServerTerm } from '../ai/safety/blocklist.js';
import {
  editProblem, impersonates, MAX_POST_ATTACHMENT_BYTES, postAsButton, MAX_POST_CHARS, planCharacterPost, postsAsCharacterNow, replyHeader, splitReplyHeader, webhookName, type IncomingMessage,
} from './characterPosts.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'retaw', place: 'dock', name: 'Dock', now: 0 });
  upsertLocation(db, { id: 'bar', planet: 'retaw', place: 'bar', name: 'Bar', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'Vael Corr', species: 'human', locationId: 'dock', now: 0 });
  setCharacterPostsEnabled(db, true);
  setPostAsCharacter(db, 'u1', true);
  return db;
}

const msg = (over: Partial<IncomingMessage> = {}): IncomingMessage => ({
  inGuild: true, authorId: 'u1', fromPerson: true, type: 'default', channelId: 'dock', parentId: null,
  content: 'Hello there.', stickers: 0, poll: false, attachmentBytes: 0, attachments: 0, ...over,
});

describe('planCharacterPost', () => {
  it('reposts a message in the location the character is at, under their name', () => {
    expect(planCharacterPost(world(), msg())).toEqual({ post: true, name: 'Vael Corr', locationId: 'dock', channelId: 'dock' });
  });

  it('reposts in a room thread at that location, through its parent channel', () => {
    const db = world();
    createRoom(db, { threadId: 't1', locationId: 'dock', ownerId: 'u1', name: 'Cabin' });
    expect(planCharacterPost(db, msg({ channelId: 't1', parentId: 'dock' }))).toEqual({
      post: true, name: 'Vael Corr', locationId: 'dock', channelId: 'dock', threadId: 't1',
    });
  });

  it('leaves everything else as typed, saying why', () => {
    const cases: [string, (db: Database.Database) => IncomingMessage][] = [
      ['not in a server', () => msg({ inGuild: false })],
      ['not a person', () => msg({ fromPerson: false })],
      ['off on this server', (db) => { setCharacterPostsEnabled(db, false); return msg(); }],
      ['not this kind of message', () => msg({ type: 'other' })],
      ['not a game location', () => msg({ channelId: 'lobby' })],
      ['not a game location', (db) => { retireLocation(db, 'dock'); return msg(); }],
      ['not a game location', () => msg({ channelId: 't9', parentId: 'dock' })],
      ['no character', () => msg({ authorId: 'u2' })],
      ['no character', (db) => { retirePlayer(db, 'u1'); return msg(); }],
      ['the player has it off', (db) => { setPostAsCharacter(db, 'u1', false); return msg(); }],
      ['the character is elsewhere', () => msg({ channelId: 'bar' })],
      ['the character is elsewhere', (db) => { setPlayerLocation(db, 'u1', null); return msg(); }],
      ['out of character', () => msg({ content: '\\ brb' })],
      ['out of character', () => msg({ content: '((ooc: dinner))' })],
      ['out of character', () => msg({ content: '// afk' })],
      ['too long', () => msg({ content: 'x'.repeat(MAX_POST_CHARS + 1) })],
      ['nothing to post', () => msg({ content: '   ' })],
      ['a sticker or a poll', () => msg({ stickers: 1 })],
      ['a sticker or a poll', () => msg({ poll: true })],
      ['attachments too big', () => msg({ attachments: 1, attachmentBytes: MAX_POST_ATTACHMENT_BYTES + 1 })],
      ['a blocked word', (db) => { addServerTerm(db, 'glowmoss'); return msg({ content: 'Selling glowmoss here.' }); }],
      ["a name Discord won't take", (db) => { db.prepare("UPDATE players SET character_name = 'Clyde' WHERE user_id = 'u1'").run(); return msg(); }],
    ];
    for (const [reason, make] of cases) {
      const db = world();
      expect(planCharacterPost(db, make(db)), reason).toEqual({ post: false, reason });
    }
  });

  it('posts an image with no text, and a reply', () => {
    expect(planCharacterPost(world(), msg({ content: '', attachments: 1, attachmentBytes: 1000 }))).toMatchObject({ post: true });
    expect(planCharacterPost(world(), msg({ type: 'reply' }))).toMatchObject({ post: true });
  });
});

describe('webhookName', () => {
  it("keeps a character's name unless Discord refuses it", () => {
    expect(webhookName('Vael Corr')).toBe('Vael Corr');
    for (const bad of ['Clyde', 'discord kid', 'DiScOrD', 'everyone', 'Here', '', '   ']) expect(webhookName(bad), bad).toBeNull();
    expect(webhookName('Everyone Else')).toBe('Everyone Else');
  });
});

describe('replyHeader', () => {
  it('is a small first line with the name and a link', () => {
    expect(replyHeader('Mira Tal', 'https://discord.com/channels/1/2/3')).toBe('-# ↪ replying to Mira Tal: https://discord.com/channels/1/2/3');
  });

  it('keeps markup and mentions in the name inert', () => {
    expect(replyHeader('*Mira* <@123> @everyone', 'https://x')).toBe('-# ↪ replying to \\*Mira\\* \\<\\@123\\> \\@everyone: https://x');
    // A nickname can't become a masked link or a channel mention in the bot's post.
    expect(replyHeader('[Mod notice](https://x.co) <#5>', 'https://x')).toBe('-# ↪ replying to \\[Mod notice\\](https://x.co) \\<\\#5\\>: https://x');
  });
});

describe('editing a post', () => {
  it('keeps the reply line out of the form', () => {
    const header = replyHeader('Mira', 'https://x');
    expect(splitReplyHeader(`${header}\nHi.\nSecond line.`)).toEqual({ header, body: 'Hi.\nSecond line.' });
    expect(splitReplyHeader('Hi.')).toEqual({ header: null, body: 'Hi.' });
    expect(splitReplyHeader(header)).toEqual({ header, body: '' });
  });

  it('checks an edit like a new post', () => {
    const db = world();
    expect(editProblem(db, 'Fine words.', null, 0)).toBeNull();
    expect(editProblem(db, '', null, 1)).toBeNull();
    expect(editProblem(db, '  ', null, 0)).toMatch(/needs some text/);
    expect(editProblem(db, 'x'.repeat(MAX_POST_CHARS), null, 0)).toBeNull();
    expect(editProblem(db, 'x'.repeat(MAX_POST_CHARS - 10), 'h'.repeat(10), 0)).toMatch(/at most 1989/);
    addServerTerm(db, 'glowmoss');
    expect(editProblem(db, 'glowmoss', null, 0)).toMatch(/not allowed/);
  });
});

describe("the sheet's switch", () => {
  it('says what it does, both ways', () => {
    expect(postAsButton('Vael', false)).toMatchObject({ label: 'Post as Vael', on: false });
    const on = postAsButton('Vael_*', true);
    expect(on.label).toBe('Posting as Vael_* ✓');
    expect(on.note).toContain('**Vael\\_\\***');
    expect(on.note).toContain('`\\`, `((` or `//`');
    expect(on.note).toMatch(/anyone there can see/);
    // Discord's own Edit and Delete don't work on a repost: say what does (2026-12-17).
    expect(on.note).toContain('To edit or delete a post, right-click or long-press it → **Apps**; `/edit` edits your latest; react ❌ to delete.');
    // Story memory (2026-12-27): the switch also decides what the narrator remembers.
    expect(on.note).toContain('The narrator remembers your posts too, as part of the scene.');
    expect(postAsButton('Vael', false).note).toBe("Press **Post as…** to have your messages in game channels reposted under your character's name and portrait, and remembered by the narrator as part of the scene.");
  });

  it("doesn't claim posting while the bot can't read messages: the switch is kept for when it can", () => {
    for (const was of [true, false]) {
      const b = postAsButton('Vael', was, false);
      expect(b.label).toBe(postAsButton('Vael', was).label);
      expect(b.note).toMatch(/aren't running on this bot yet/);
      expect(b.note).not.toMatch(/are reposted as/);
      expect(b.note).toContain(was ? '**on**' : '**off**');
    }
  });
});

describe('names that would pass for someone else (the review of 2026-12-14)', () => {
  it("refuses the game's AI voices and another active character's name, in any case or spacing", () => {
    const db = world();
    expect(impersonates(db, 'u1', 'The Curious')).toBe(true);
    expect(impersonates(db, 'u1', 'the  curious')).toBe(true);
    expect(impersonates(db, 'u1', 'The Order')).toBe(true);
    expect(impersonates(db, 'u1', 'The Safety')).toBe(true);
    setWorldAiName(db, 'Mother');
    expect(impersonates(db, 'u1', 'mother')).toBe(true);
    expect(impersonates(db, 'u1', 'The Curious')).toBe(false);
    // The bot's own name, apart from the narrator's (review, 2026-12-17): its posts would look like the bot's.
    expect(impersonates(db, 'u1', 'Roleplay')).toBe(false);
    setBotName(db, 'Roleplay');
    expect(impersonates(db, 'u1', 'roleplay')).toBe(true);
    expect(impersonates(db, 'u1', 'mother')).toBe(true);
    createPlayer(db, { userId: 'u2', characterName: 'Mira Tal', species: 'human', locationId: 'bar', now: 0 });
    expect(impersonates(db, 'u1', 'MIRA TAL')).toBe(true);
    expect(impersonates(db, 'u2', 'Mira Tal')).toBe(false); // their own name
    retirePlayer(db, 'u2');
    expect(impersonates(db, 'u1', 'Mira Tal')).toBe(false); // retired characters don't count
    expect(impersonates(db, 'u1', 'Vael Corr')).toBe(false);
  });

  it('leaves such a message as typed', () => {
    const db = world();
    createPlayer(db, { userId: 'u2', characterName: 'Vael Corr', species: 'human', locationId: 'bar', now: 0 });
    expect(planCharacterPost(db, msg())).toEqual({ post: false, reason: "the narrator's or another character's name" });
  });

  it("a rejoining player keeps their switch: it's the person's choice, not the character's", () => {
    for (const was of [true, false]) {
      const db = world();
      setPostAsCharacter(db, 'u1', was);
      retirePlayer(db, 'u1');
      createPlayer(db, { userId: 'u1', characterName: 'Someone New', species: 'human', locationId: 'dock', now: 1 });
      expect(getPlayer(db, 'u1')?.post_as_character, String(was)).toBe(was ? 1 : 0);
    }
  });

  it('posts by default: a new player in a world where no GM touched the switch', () => {
    const db = world();
    db.prepare("DELETE FROM config WHERE key = 'character_posts'").run();
    createPlayer(db, { userId: 'u3', characterName: 'Newcomer', species: 'human', locationId: 'dock', now: 1 });
    expect(planCharacterPost(db, msg({ authorId: 'u3' }))).toMatchObject({ post: true, name: 'Newcomer' });
  });
});

describe('postsAsCharacterNow — said in the welcome', () => {
  it('only while the bot reads messages and both switches are on', () => {
    const db = world();
    expect(postsAsCharacterNow(db, 'u1', true)).toBe(true);
    expect(postsAsCharacterNow(db, 'u1', false)).toBe(false);
    expect(postsAsCharacterNow(db, 'nobody', true)).toBe(false);
    setPostAsCharacter(db, 'u1', false);
    expect(postsAsCharacterNow(db, 'u1', true)).toBe(false);
    setPostAsCharacter(db, 'u1', true);
    setCharacterPostsEnabled(db, false);
    expect(postsAsCharacterNow(db, 'u1', true)).toBe(false);
  });
});
