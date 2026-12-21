import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createRoom } from '../db/repositories/rooms.js';
import { loadCommands } from '../lib/loadCommands.js';
import { currentRoom, enterRoomPresence } from '../world/roomPresence.js';

// Acting where the character is (2026-12-21): operators see every place's channel. An action typed in a place
// (or a thread under it) where their character isn't is refused privately, before anything runs.
let db: Database.Database;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const { default: interactionCreate } = await import('./interactionCreate.js');

function world() {
  db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'P', place: 'dock', name: 'Dock', now: 0 });
  upsertLocation(db, { id: 'pier', planet: 'P', place: 'pier', name: 'Pier', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'Kestrel', species: 's', locationId: 'dock', now: 0 });
  createRoom(db, { threadId: 'den', locationId: 'dock', ownerId: 'u1', name: 'Den' });
}

function typed(channelId: string, opts: { acts?: boolean; parentId?: string } = {}) {
  const run = vi.fn(async () => {});
  const commands = new Map<string, unknown>([['act', { execute: run, ...(opts.acts === false ? {} : { actsInWorld: true }) }]]);
  const channel = opts.parentId ? { isThread: () => true, parentId: opts.parentId } : { isThread: () => false };
  const interaction = {
    commandName: 'act', guildId: 'g1', channelId, channel, user: { id: 'u1' }, replied: false, deferred: false,
    isAutocomplete: () => false, isChatInputCommand: () => true, isMessageContextMenuCommand: () => false, isButton: () => false,
    client: { commands }, deferReply: vi.fn(async () => {}), reply: vi.fn(async () => {}), editReply: vi.fn(async () => {}), followUp: vi.fn(async () => {}),
  };
  return { interaction, run, go: () => interactionCreate.execute(interaction) };
}

describe('the router: an action where the character is not', () => {
  it("in another place's channel: a private refusal, the command never runs, nothing deferred", async () => {
    world();
    const t = typed('pier');
    await t.go();
    expect(t.run).not.toHaveBeenCalled();
    expect(t.interaction.deferReply).not.toHaveBeenCalled();
    expect(t.interaction.reply).toHaveBeenCalledWith({ content: "Your character isn't here, so nothing was done. They're at <#dock>.", flags: 64 });
  });

  it('in a thread under another place: refused, and where the character stands is unchanged', async () => {
    world();
    enterRoomPresence(db, 'u1', 'den', 0);
    const t = typed('a-thread', { parentId: 'pier' });
    await t.go();
    expect(t.run).not.toHaveBeenCalled();
    expect(currentRoom(db, 'u1')?.thread_id).toBe('den');
  });

  it("where the character is, a room's thread there, or a channel that is no place: runs", async () => {
    world();
    for (const [channelId, parentId] of [['dock'], ['den', 'dock'], ['off-topic']] as [string, string?][]) {
      const t = typed(channelId, parentId ? { parentId } : {});
      await t.go();
      expect(t.run).toHaveBeenCalledTimes(1);
      expect(t.interaction.reply).not.toHaveBeenCalled();
    }
  });

  it('a command that is no action (inventory, the GM tools) runs anywhere', async () => {
    world();
    const t = typed('pier', { acts: false });
    await t.go();
    expect(t.run).toHaveBeenCalledTimes(1);
  });

  it('a failure checking never stops the command', async () => {
    world();
    db.exec('DROP TABLE rooms');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = typed('dock');
    await t.go();
    expect(t.run).toHaveBeenCalledTimes(1);
  });
});

describe('which commands act in the world', () => {
  // A new command must be put on one side: add it here.
  const ACTIONS = ['accuse', 'apprehend', 'buy', 'cargo', 'charter', 'craft', 'do', 'drink', 'drop', 'eat', 'gather', 'give', 'hunt', 'look',
    'i', 'loot', 'mine', 'move', 'payfine', 'pickup', 'pillage', 'play', 'roleplay', 'room', 'rp', 'sell', 'steal', 'trade'];
  const NOT_ACTIONS = ['ai', 'balance', 'character', 'edit', 'gm', 'help', 'inventory', 'map', 'ping', 'profile', 'register', 'wanted', 'weather'];

  it('every action is flagged, nothing else is, and every command is one or the other', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const commands = await loadCommands();
    warn.mockRestore();
    const flagged = commands.filter((c) => c.actsInWorld).map((c) => c.data.name).sort();
    const rest = commands.filter((c) => !c.actsInWorld).map((c) => c.data.name).sort();
    expect(flagged).toEqual([...ACTIONS].sort());
    expect(rest).toEqual([...NOT_ACTIONS].sort());
  });
});
