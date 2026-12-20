import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer } from '../db/repositories/players.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { addRoomKey, createRoom } from '../db/repositories/rooms.js';
import { currentRoom } from '../world/roomPresence.js';

let db: Database.Database;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const { default: interactionCreate } = await import('./interactionCreate.js');

function command(channelId: string, onRun: () => void = () => {}) {
  const commands = new Map<string, unknown>([['look', { execute: async () => onRun() }]]);
  return {
    commandName: 'look', guildId: 'g1', channelId, user: { id: 'u1' }, replied: false, deferred: false,
    isAutocomplete: () => false, isChatInputCommand: () => true, isMessageContextMenuCommand: () => false, isButton: () => false,
    client: { commands }, deferReply: vi.fn(async () => {}), reply: vi.fn(async () => {}), editReply: vi.fn(async () => {}), followUp: vi.fn(async () => {}),
  };
}

describe('where a character is: where they last used a command (2026-12-20)', () => {
  it("a command in a room's thread puts them in it before it runs; one in the place's channel takes them out; elsewhere, no change", async () => {
    db = new Database(':memory:');
    applySchema(db);
    upsertLocation(db, { id: 'dock', planet: 'retaw', place: 'dock', name: 'dock', now: 0 });
    createPlayer(db, { userId: 'u1', characterName: 'Derpy', species: 'human', locationId: 'dock', now: 0 });
    createRoom(db, { threadId: 'den', locationId: 'dock', ownerId: 'u1', name: 'Den' });
    let seen: string | null | undefined;
    await interactionCreate.execute(command('den', () => { seen = currentRoom(db, 'u1')?.thread_id ?? null; }));
    expect(seen).toBe('den');
    await interactionCreate.execute(command('bot-commands'));
    expect(currentRoom(db, 'u1')?.thread_id).toBe('den');
    await interactionCreate.execute(command('dock'));
    expect(currentRoom(db, 'u1')).toBeNull();
    addRoomKey(db, 'den', 'u2'); // nothing to do with u1
  });

  it('a failure noting where it was used never stops the command (review)', async () => {
    db = new Database(':memory:');
    applySchema(db);
    db.exec('DROP TABLE room_presence');
    let ran = false;
    await interactionCreate.execute(command('dock', () => { ran = true; }));
    expect(ran).toBe(true);
  });

  it("the /look picker is judged by the channel it's typed in, before the command runs", async () => {
    db = new Database(':memory:');
    applySchema(db);
    upsertLocation(db, { id: 'dock', planet: 'retaw', place: 'dock', name: 'dock', now: 0 });
    createPlayer(db, { userId: 'u1', characterName: 'Derpy', species: 'human', locationId: 'dock', now: 0 });
    createPlayer(db, { userId: 'u2', characterName: 'Vael', species: 'corvid', locationId: 'dock', now: 0 });
    createRoom(db, { threadId: 'den', locationId: 'dock', ownerId: 'u1', name: 'Den' });
    const respond = vi.fn(async () => {});
    const picker = (channelId: string) => ({
      commandName: 'look', guildId: 'g1', channelId, user: { id: 'u1' }, isAutocomplete: () => true,
      options: { getFocused: (full?: boolean) => (full ? { name: 'who', value: '' } : '') }, respond,
    });
    await interactionCreate.execute(picker('den'));
    expect(respond).toHaveBeenLastCalledWith([]); // in the Den, Vael (in the main area) isn't there
    await interactionCreate.execute(picker('dock'));
    expect(respond).toHaveBeenLastCalledWith([{ name: 'Vael', value: 'u2' }]);
    expect(currentRoom(db, 'u1')).toBeNull(); // typing changes nothing
  });
});
