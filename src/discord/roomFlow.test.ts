/** The room functions /room and /do share (2026-12-18), against a fake client. */
import { ChannelType, type Client } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { ACTOR, buildWorld } from '../ai/doEval/world.js';
import { addRoomKey, createRoom, getRoom, hasRoomKey } from '../db/repositories/rooms.js';
import room from '../commands/room.js';
import { currentRoom, enterRoomPresence } from '../world/roomPresence.js';
import { createRoomFor, disbandRoomFor, enterRoomFor, enterableRooms, roomKeyFor } from './roomFlow.js';

// For /room run as Discord runs it (2026-12-20): its database is the test's.
let routedDb: ReturnType<typeof buildWorld>;
vi.mock('../db/connection.js', async (real) => ({ ...(await real<typeof import('../db/connection.js')>()), getDb: () => routedDb }));

function fakeClient(opts: { createFails?: boolean; notText?: boolean } = {}) {
  const log: string[] = [];
  const thread = (id: string) => ({
    id,
    archived: false,
    isThread: () => true,
    setArchived: async () => {},
    delete: async () => { log.push(`delete ${id}`); },
    members: {
      add: async (u: string) => { log.push(`add ${u} to ${id}`); },
      remove: async (u: string) => { log.push(`remove ${u} from ${id}`); },
    },
  });
  const location = {
    type: opts.notText ? ChannelType.GuildVoice : ChannelType.GuildText,
    threads: {
      create: async (o: { name: string; type: ChannelType; invitable: boolean }) => {
        log.push(`create "${o.name}" private=${o.type === ChannelType.PrivateThread} invitable=${o.invitable}`);
        if (opts.createFails) throw new Error('Missing Permissions');
        return thread('t-new');
      },
    },
  };
  const client = { channels: { fetch: async (id: string) => (id === 'main-complex' ? location : id.startsWith('t-') ? thread(id) : null) } };
  return { client: client as unknown as Client, log };
}

describe('room functions shared by /room and /do', () => {
  it('create: a private, non-invitable thread in the location channel, the owner added, the room recorded', async () => {
    const db = buildWorld();
    const { client, log } = fakeClient();
    expect(await createRoomFor(client, db, ACTOR, 'The Den')).toEqual({ ok: true, reply: 'Created your room "The Den".' });
    expect(log).toEqual(['create "The Den" private=true invitable=false', 'add kestrel to t-new']);
    expect(getRoom(db, 't-new')).toMatchObject({ owner_id: ACTOR, location_id: 'main-complex', name: 'The Den' });
    // One room per place.
    expect(await createRoomFor(client, db, ACTOR, 'Another')).toEqual({ ok: false, reply: 'You already own a room here.' });
  });

  it("create: no thread permission or no text channel says so and records nothing", async () => {
    const db = buildWorld();
    expect(await createRoomFor(fakeClient({ createFails: true }).client, db, ACTOR, 'The Den')).toEqual({ ok: false, reply: "Couldn't create the room — check my thread permissions." });
    expect(await createRoomFor(fakeClient({ notText: true }).client, db, ACTOR, 'The Den')).toEqual({ ok: false, reply: 'You must be at a location.' });
    expect(getRoom(db, 't-new')).toBeUndefined();
  });

  it('enter: checked again, so a key taken back since is refused', async () => {
    const db = buildWorld();
    createRoom(db, { threadId: 't-office', locationId: 'main-complex', ownerId: 'doran', name: 'Back Office' });
    const { client, log } = fakeClient();
    expect(enterableRooms(db, ACTOR)).toEqual([]);
    expect(await enterRoomFor(client, db, ACTOR, 't-office')).toEqual({ ok: false, reply: "You don't have a key to that room." });
    addRoomKey(db, 't-office', ACTOR);
    expect(enterableRooms(db, ACTOR).map((r) => r.thread_id)).toEqual(['t-office']);
    expect(await enterRoomFor(client, db, ACTOR, 't-office')).toEqual({ ok: true, reply: 'Entered "Back Office": <#t-office>. A command used in <#main-complex> takes you back out.' });
    // In it now (2026-12-20): its own people and lines.
    expect(currentRoom(db, ACTOR)?.thread_id).toBe('t-office');
    expect(log).toEqual(['add kestrel to t-office']);
    expect(await enterRoomFor(client, db, ACTOR, 't-gone')).toEqual({ ok: false, reply: 'That room no longer exists.' });
  });

  it('/room key follows the room (2026-12-20): only someone here with you; taking a key back works on anyone', async () => {
    const db = buildWorld();
    const { client } = fakeClient();
    createRoom(db, { threadId: 't-den', locationId: 'main-complex', ownerId: ACTOR, name: 'The Den' });
    createRoom(db, { threadId: 't-office', locationId: 'main-complex', ownerId: 'doran', name: 'Back Office' });
    const refused = { ok: false, reply: "They aren't here with you." };
    // The owner in their own room, Vael out in the main area: not together, and told where keys are given.
    enterRoomPresence(db, ACTOR, 't-den', 0);
    expect(await roomKeyFor(client, db, ACTOR, 'vael', 'grant')).toEqual({ ok: false, reply: "They aren't here with you. You're in your room: give keys from <#main-complex>." });
    expect(hasRoomKey(db, 't-den', 'vael')).toBe(false);
    // Both out in the main area: given.
    db.prepare("DELETE FROM room_presence WHERE user_id = ?").run(ACTOR);
    expect((await roomKeyFor(client, db, ACTOR, 'vael', 'grant')).ok).toBe(true);
    // Doran inside his own room while the owner is out: not together.
    enterRoomPresence(db, 'doran', 't-office', 0);
    expect(await roomKeyFor(client, db, ACTOR, 'doran', 'grant')).toEqual(refused);
    // Someone at another place, or with no character: the same words.
    db.prepare("UPDATE players SET current_location_id = 'refinery' WHERE user_id = 'vael'").run();
    expect(await roomKeyFor(client, db, ACTOR, 'vael', 'grant')).toEqual(refused);
    expect(await roomKeyFor(client, db, ACTOR, 'nobody', 'grant')).toEqual(refused);
    expect(hasRoomKey(db, 't-den', 'nobody')).toBe(false);
    // Yourself: your own words.
    expect(await roomKeyFor(client, db, ACTOR, ACTOR, 'grant')).toEqual({ ok: false, reply: 'You can always enter your own room.' });
    // Both in someone else's room (the owner holds a key to Doran's office): given (review).
    addRoomKey(db, 't-office', ACTOR);
    enterRoomPresence(db, ACTOR, 't-office', 0);
    expect(await roomKeyFor(client, db, ACTOR, 'doran', 'grant')).toEqual({ ok: true, reply: 'Gave <@doran> a key. They can `/room enter` here.' });
    // Taking a key back works wherever they are (Vael, at another place, still held one).
    expect(await roomKeyFor(client, db, ACTOR, 'vael', 'revoke')).toEqual({ ok: true, reply: "Revoked <@vael>'s key." });
    expect(hasRoomKey(db, 't-den', 'vael')).toBe(false);
  });

  it("/room key typed in a room's thread the owner can't be in is turned down; revoke still works there (2026-12-20)", async () => {
    const db = buildWorld();
    routedDb = db;
    createRoom(db, { threadId: 't-den', locationId: 'main-complex', ownerId: ACTOR, name: 'The Den' });
    createRoom(db, { threadId: 't-office', locationId: 'main-complex', ownerId: 'doran', name: 'Back Office' });
    addRoomKey(db, 't-den', 'doran');
    const replies: string[] = [];
    const typed = (sub: string, channelId: string) => ({
      guildId: 'g1', channelId, user: { id: ACTOR }, client: fakeClient().client,
      options: { getSubcommand: () => sub, getUser: () => ({ id: 'vael' }) },
      editReply: async (r: string) => { replies.push(r); },
    });
    await room.execute(typed('key', 't-office') as never);
    expect(replies.at(-1)).toBe("You don't have a key to that room. Nothing was done.");
    expect(hasRoomKey(db, 't-den', 'vael')).toBe(false);
    addRoomKey(db, 't-den', 'vael');
    await room.execute(typed('revoke', 't-office') as never);
    expect(replies.at(-1)).toBe("Revoked <@vael>'s key.");
    // Typed in their own room's thread (the router put them in it): past the thread check, to the rule's own answer,
    // since Vael, with no key, can only be out in the main area (review).
    enterRoomPresence(db, ACTOR, 't-den', 0);
    await room.execute(typed('key', 't-den') as never);
    expect(replies.at(-1)).toBe("They aren't here with you. You're in your room: give keys from <#main-complex>.");
  });

  it('keys: given and taken back (the holder taken out of the thread); disband deletes the thread and the room', async () => {
    const db = buildWorld();
    const { client, log } = fakeClient();
    expect(await roomKeyFor(client, db, ACTOR, 'vael', 'grant')).toEqual({ ok: false, reply: "You don't own a room here." });
    createRoom(db, { threadId: 't-den', locationId: 'main-complex', ownerId: ACTOR, name: 'The Den' });
    expect(await roomKeyFor(client, db, ACTOR, 'vael', 'grant')).toEqual({ ok: true, reply: 'Gave <@vael> a key. They can `/room enter` here.' });
    expect(hasRoomKey(db, 't-den', 'vael')).toBe(true);
    expect(await roomKeyFor(client, db, ACTOR, 'vael', 'revoke')).toEqual({ ok: true, reply: "Revoked <@vael>'s key." });
    expect(hasRoomKey(db, 't-den', 'vael')).toBe(false);
    expect(await disbandRoomFor(client, db, ACTOR)).toEqual({ ok: true, reply: 'Room disbanded.' });
    expect(getRoom(db, 't-den')).toBeUndefined();
    expect(log).toEqual(['remove vael from t-den', 'delete t-den']);
    expect(await disbandRoomFor(client, db, ACTOR)).toEqual({ ok: false, reply: "You don't own a room here." });
  });
});

describe('/room create', () => {
  it("caps a name at 100 characters, as /do's room names are (review, 2026-12-18)", () => {
    const create = room.data.toJSON().options!.find((o) => o.name === 'create') as { options: { name: string; max_length?: number }[] };
    expect(create.options.find((o) => o.name === 'name')!.max_length).toBe(100);
  });
});

it("/room key's description says it's for someone here with you (2026-12-20)", () => {
  const key = (room.data.toJSON().options ?? []).find((o) => o.name === 'key');
  expect(key?.description).toBe('Give someone here with you a key to your room');
});
