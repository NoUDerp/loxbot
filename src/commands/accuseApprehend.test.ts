import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { addRoomKey, createRoom } from '../db/repositories/rooms.js';
import { getWanted, lastAccusedAt } from '../db/repositories/wanted.js';
import { setSpawnLocationId } from '../db/repositories/config.js';
import { markWanted } from '../world/law.js';
import { enterRoomPresence } from '../world/roomPresence.js';

// /accuse and /apprehend follow the room (2026-12-20), run as Discord runs them.
let db: Database.Database;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const law = vi.hoisted(() => ({
  afterAccuse: vi.fn(async () => {}),
  afterApprehend: vi.fn(async () => {}),
  discordLawSinks: vi.fn(() => ({})),
}));
vi.mock('../discord/lawEffects.js', () => law);
vi.mock('../discord/movementDeps.js', () => ({ buildMovementDeps: () => ({}) }));

const { default: accuse } = await import('./accuse.js');
const { default: apprehend } = await import('./apprehend.js');
const { default: interactionCreate } = await import('../events/interactionCreate.js');

beforeEach(() => {
  db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'P', place: 'dock', name: 'Dock', now: 0 });
  upsertLocation(db, { id: 'pier', planet: 'P', place: 'pier', name: 'Pier', now: 0 });
  setSpawnLocationId(db, 'pier');
  for (const [id, name] of [['u1', 'Kestrel'], ['u2', 'Vael'], ['u3', 'Doran']]) {
    createPlayer(db, { userId: id, characterName: name, species: 's', locationId: 'dock', now: 0 });
  }
  createRoom(db, { threadId: 'den', locationId: 'dock', ownerId: 'u1', name: 'Den' });
  addRoomKey(db, 'den', 'u2');
  // Kestrel and Vael in the Den; Doran out in the main area. Vael and Doran are wanted.
  enterRoomPresence(db, 'u1', 'den', 0);
  enterRoomPresence(db, 'u2', 'den', 0);
  for (const id of ['u2', 'u3']) markWanted(db, { userId: id, crime: 'theft', finable: 1, fine: 50, victimId: null }, Date.now());
  law.afterAccuse.mockClear();
  law.afterApprehend.mockClear();
});

function run(as: string, channelId: string, other: string) {
  const interaction = {
    guildId: 'g1', channelId, user: { id: as }, client: {}, guild: null,
    options: { getUser: () => ({ id: other, username: other, toString: () => `<@${other}>` }) },
    editReply: vi.fn(async () => {}),
    followUp: vi.fn(async () => ({ id: `fu-${channelId}`, channelId })),
  };
  const last = () => (interaction.editReply.mock.calls.at(-1) as unknown as [{ content: string }])[0].content;
  return { interaction: interaction as never, raw: interaction, last };
}

describe('/accuse follows the room', () => {
  it('accuses someone in the same room; the announcement goes where it was typed', async () => {
    db.prepare("DELETE FROM wanted WHERE user_id = 'u2'").run();
    const r = run('u1', 'den', 'u2');
    await accuse.execute(r.interaction);
    expect(r.last()).toBe('You accuse <@u2>. They are now WANTED.');
    expect(getWanted(db, 'u2')).toBeDefined();
    expect(law.afterAccuse).toHaveBeenCalledTimes(1);
    // Its announcement is the command's follow-up: posted in the thread it was typed in.
    const post = (law.afterAccuse.mock.calls[0] as unknown[])[5] as (c: { text: string; summary: string; pings: string[] }) => Promise<unknown>;
    await post({ text: '*Kes accuses Vael.*', summary: '⚖️ Kes accuses Vael · Vael is now wanted', pings: ['u1', 'u2'] });
    // A card with its icon line, pinging both (2026-12-28).
    // It's part of the scene, as the /do accusation is (review minor, 2026-12-28).
    const { newestSceneRows } = await import('../db/repositories/sceneLines.js');
    expect(newestSceneRows(db, 'den', 5).map((l) => l.text)).toEqual(['Kes accuses Vael.']); // kept as narration is, without italics
    expect(r.raw.followUp).toHaveBeenCalledWith(expect.objectContaining({
      content: '<@u1> <@u2>',
      allowedMentions: { users: ['u1', 'u2'] },
      embeds: [expect.objectContaining({ description: '**⚖️ Kes accuses Vael · Vael is now wanted**\n*Kes accuses Vael.*' })],
    }));
  });

  it('refuses someone out in the main area: no cooldown, nothing announced', async () => {
    db.prepare("DELETE FROM wanted WHERE user_id = 'u3'").run();
    const r = run('u1', 'den', 'u3');
    await accuse.execute(r.interaction);
    expect(r.last()).toBe('Cannot accuse: They are not here.');
    expect(getWanted(db, 'u3')).toBeUndefined();
    expect(lastAccusedAt(db, 'u1')).toBeUndefined();
    expect(law.afterAccuse).not.toHaveBeenCalled();
  });

  it("is refused when typed in a room's thread you aren't in", async () => {
    const r = run('u3', 'den', 'u1');
    await accuse.execute(r.interaction);
    expect(r.last()).toBe("You don't have a key to that room. Nothing was done.");
    expect(getWanted(db, 'u1')).toBeUndefined();
  });
});

describe('/apprehend follows the room', () => {
  it('takes down a wanted character in the same room', async () => {
    const r = run('u1', 'den', 'u2');
    await apprehend.execute(r.interaction);
    expect(r.last()).toBe('You apprehend Vael. Justice is served.');
    expect(law.afterApprehend).toHaveBeenCalledTimes(1);
    // Announced in the place's channel; the corpse lies on the place's ground (review, 2026-12-20).
    expect((law.afterApprehend.mock.calls[0] as unknown[])[5]).toMatchObject({ fromLocationId: 'dock' });
    expect(db.prepare("SELECT location_id FROM corpses WHERE owner_id = 'u2'").all()).toEqual([{ location_id: 'dock' }]);
  });

  it('refuses a wanted character out in the main area: no one is killed', async () => {
    const r = run('u1', 'den', 'u3');
    await apprehend.execute(r.interaction);
    expect(r.last()).toBe('Cannot apprehend: They are not here.');
    expect(getPlayer(db, 'u3')).toMatchObject({ state: 'active', current_location_id: 'dock' });
    expect(getWanted(db, 'u3')).toBeDefined();
    expect(law.afterApprehend).not.toHaveBeenCalled();
  });

  it("is refused when typed in a room's thread you aren't in", async () => {
    const r = run('u3', 'den', 'u2');
    await apprehend.execute(r.interaction);
    expect(r.last()).toBe("You don't have a key to that room. Nothing was done.");
    expect(getPlayer(db, 'u2')).toMatchObject({ state: 'active' });
  });
});

it("through the router: /apprehend typed in the place's channel takes you out of the room first, so someone in it is out of reach", async () => {
  const r = run('u1', 'dock', 'u2');
  Object.assign(r.raw, {
    commandName: 'apprehend', replied: false, deferred: false, client: { commands: new Map([['apprehend', apprehend]]) },
    isAutocomplete: () => false, isChatInputCommand: () => true, isMessageContextMenuCommand: () => false, isButton: () => false,
    deferReply: vi.fn(async () => {}), reply: vi.fn(async () => {}),
  });
  await interactionCreate.execute(r.raw);
  expect(r.last()).toBe('Cannot apprehend: They are not here.');
  expect(getPlayer(db, 'u2')).toMatchObject({ state: 'active', current_location_id: 'dock' });
});

function routed(r: ReturnType<typeof run>, name: string, command: unknown) {
  Object.assign(r.raw, {
    commandName: name, replied: false, deferred: false, client: { commands: new Map([[name, command]]) },
    isAutocomplete: () => false, isChatInputCommand: () => true, isMessageContextMenuCommand: () => false, isButton: () => false,
    deferReply: vi.fn(async () => {}), reply: vi.fn(async () => {}),
  });
  return r.raw;
}

it("through the router: /accuse typed in the room's thread puts you in it first, so someone in it can be accused (review)", async () => {
  db.prepare("DELETE FROM room_presence WHERE user_id = 'u1'").run(); // Kestrel out in the main area
  db.prepare("DELETE FROM wanted WHERE user_id = 'u2'").run();
  const r = run('u1', 'den', 'u2');
  await interactionCreate.execute(routed(r, 'accuse', accuse));
  expect(r.last()).toBe('You accuse <@u2>. They are now WANTED.');
  expect(getWanted(db, 'u2')).toBeDefined();
});

it('someone whose key was taken counts as out in the main area, even with a stale record (review)', async () => {
  db.prepare("DELETE FROM room_keys WHERE user_id = 'u2'").run(); // the room_presence row is left behind
  const fromRoom = run('u1', 'den', 'u2');
  await apprehend.execute(fromRoom.interaction);
  expect(fromRoom.last()).toBe('Cannot apprehend: They are not here.');
  const fromMain = run('u3', 'dock', 'u2');
  await apprehend.execute(fromMain.interaction);
  expect(fromMain.last()).toBe('You apprehend Vael. Justice is served.');
});
