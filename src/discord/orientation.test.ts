import Database from 'better-sqlite3';
import { ChannelType, GatewayIntentBits, IntentsBitField, type ButtonInteraction, type Client } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { addSpecies } from '../db/repositories/species.js';
import { getOrientationButton, setSpawnLocationId } from '../db/repositories/config.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { registerCharacter } from '../commands/register.js';
import { addBalance, getBalance, getPlayer, setImprisoned } from '../db/repositories/players.js';

let db: Database.Database;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
// The profile screen calls the AI; tests never do.
vi.mock('./profileCheck.js', () => ({ narratorNote: async () => null, checkProfileAfterSave: async () => null }));
const { postOrientationButton, runOrientation, STANDING_TEXT } = await import('./orientation.js');

beforeEach(() => {
  db = new Database(':memory:');
  applySchema(db);
  addSpecies(db, 'vulpine');
  upsertLocation(db, { id: 'spawn', planet: 'abrogate', place: 'dock', name: 'abrogate-dock', now: 1 });
  setSpawnLocationId(db, 'spawn');
});

function fakeClient(channels: Record<string, unknown>) {
  return { channels: { fetch: vi.fn(async (id: string) => channels[id] ?? null) } } as unknown as Client;
}

function textChannel(sendResult: () => Promise<{ id: string }>) {
  const deleted: string[] = [];
  return {
    type: ChannelType.GuildText,
    isTextBased: () => true,
    send: vi.fn(sendResult),
    messages: { delete: vi.fn(async (id: string) => { deleted.push(id); }) },
    deleted,
  };
}

describe('postOrientationButton — the standing Begin Orientation message', () => {
  it('posts the button, remembers it, and deletes the one posted before', async () => {
    let n = 0;
    const a = textChannel(async () => ({ id: `m${++n}` }));
    const client = fakeClient({ a });
    expect(await postOrientationButton(client, db, 'a')).toBeNull();
    expect(a.send).toHaveBeenCalledWith(expect.objectContaining({ content: STANDING_TEXT }));
    const row = (a.send.mock.calls[0] as unknown as [{ components: { toJSON(): { components: { custom_id: string; label: string }[] } }[] }])[0].components[0].toJSON();
    expect(row.components[0]).toMatchObject({ custom_id: 'orientation:begin', label: 'Begin Orientation' });
    expect(getOrientationButton(db)).toEqual({ channelId: 'a', messageId: 'm1' });
    expect(await postOrientationButton(client, db, 'a')).toBeNull();
    expect(a.deleted).toEqual(['m1']);
    expect(getOrientationButton(db)).toEqual({ channelId: 'a', messageId: 'm2' });
  });

  it('says why when it cannot post, and keeps the old button', async () => {
    const ok = textChannel(async () => ({ id: 'm1' }));
    const denied = textChannel(async () => { throw new Error('Missing Permissions'); });
    const client = fakeClient({ ok, denied });
    await postOrientationButton(client, db, 'ok');
    expect(await postOrientationButton(client, db, 'denied')).toMatch(/send messages/);
    expect(await postOrientationButton(client, db, 'missing')).toMatch(/can't see/);
    expect(ok.deleted).toEqual([]);
    expect(getOrientationButton(db)).toEqual({ channelId: 'ok', messageId: 'm1' });
  });
});

describe('runOrientation — a player who already has a character', () => {
  function pressBegin(choice: 'orientation:start-over' | 'orientation:keep' | null) {
    const update = vi.fn(async () => {});
    const prompt = {
      // The prompt's answer, then nothing: the wizard's next wait times out.
      awaitMessageComponent: vi.fn(async () => {
        if (!choice || prompt.awaitMessageComponent.mock.calls.length > 1) throw new Error('time');
        return { customId: choice, update };
      }),
    };
    const interaction = {
      guildId: 'g1',
      user: { id: 'u1' },
      guild: { members: { fetch: vi.fn(async () => ({})) } },
      reply: vi.fn(async () => {}),
      editReply: vi.fn(async () => {}),
      fetchReply: vi.fn(async () => prompt),
    };
    return { interaction, update, run: () => runOrientation(interaction as unknown as ButtonInteraction) };
  }

  it('is asked to confirm before starting over, and keeping changes nothing', async () => {
    registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: Date.now() }, () => 0);
    const { interaction, update, run } = pressBegin('orientation:keep');
    await run();
    const ask = (interaction.reply.mock.calls[0] as unknown as [{ content: string; components: { toJSON(): { components: { custom_id: string; label: string; style: number }[] } }[] }])[0];
    expect(ask.content).toMatch(/Start over from scratch\?.*Loxen will be deleted for good/s);
    expect(ask.content).toMatch(/if you stop partway, nothing changes/);
    expect(ask.components[0].toJSON().components.map((b) => b.label)).toEqual(['Start over', 'Keep my character']);
    expect(update).toHaveBeenCalledWith({ content: 'You keep **Loxen**. Nothing changed.', components: [] });
    expect(getPlayer(db, 'u1')?.character_name).toBe('Loxen');
  });

  it('a prompt left unanswered changes nothing', async () => {
    registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: Date.now() }, () => 0);
    const { interaction, run } = pressBegin(null);
    await run();
    expect(interaction.editReply).toHaveBeenCalledWith({ content: 'You keep **Loxen**. Nothing changed.', components: [] });
  });

  it('is told why when starting over is not allowed now, with no prompt', async () => {
    registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: Date.now() }, () => 0);
    setImprisoned(db, 'u1', true, 'theft');
    const { interaction, run } = pressBegin('orientation:start-over');
    await run();
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    expect((interaction.reply.mock.calls[0] as unknown as [{ content: string }])[0].content)
      .toBe("You already have a character, **Loxen**. You can't start over from scratch right now: you're held in a cell; start over once you're released.");
    expect(interaction.fetchReply).not.toHaveBeenCalled();
  });

  it('confirming moves the same message on to the rules, and the character stays until the form is sent', async () => {
    registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: Date.now() }, () => 0);
    const { interaction, update, run } = pressBegin('orientation:start-over');
    await run();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringMatching(/^Welcome aboard/) }));
    expect(interaction.editReply).toHaveBeenLastCalledWith({
      content: 'Orientation timed out — start again from the orientation channel. **Loxen** is unchanged.', components: [],
    });
    expect(getPlayer(db, 'u1')?.character_name).toBe('Loxen');
  });
});

describe('runOrientation — starting over, all the way through', () => {
  function channel(id: string) {
    return { id, permissionOverwrites: { edit: vi.fn(async () => {}), delete: vi.fn(async () => {}) }, send: vi.fn(async () => ({ id: 'p' })) };
  }

  it('deletes the old character at the save, answers the form first, and tidies Discord after', async () => {
    addSpecies(db, 'corvid');
    upsertLocation(db, { id: 'far', planet: 'abrogate', place: 'market', name: 'abrogate-market', now: 1 });
    registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: Date.now() }, () => 0);
    db.prepare("UPDATE players SET current_location_id = 'far' WHERE user_id = 'u1'").run();
    addBalance(db, 'u1', 5000);
    db.prepare("INSERT INTO rooms VALUES ('t1','far','u1','Den',0), ('t2','spawn','u2','Nest',1)").run();
    db.prepare("INSERT INTO room_keys VALUES ('t2','u1')").run();

    const order: string[] = [];
    const far = channel('far');
    const spawn = channel('spawn');
    const thread = { isThread: () => true, delete: vi.fn(async () => { order.push('thread deleted'); }) };
    const guestRoom = {
      isThread: () => true, archived: false,
      members: { remove: vi.fn(async () => { order.push('left guest room'); }) }, setArchived: async () => {},
    };
    far.permissionOverwrites.delete.mockImplementation(async () => { order.push('old view revoked'); });
    const fields: Record<string, string> = { name: 'Mira', pronouns: 'xe/xem', bio: 'A crow.', portrait: '' };
    const sub = {
      deferred: false,
      replied: false,
      fields: { getTextInputValue: (id: string) => fields[id] ?? '' },
      // Answering the form fails (e.g. it was already answered): the steps after must still run (review).
      deferReply: vi.fn(async () => { order.push('form answered'); throw new Error('Interaction has already been acknowledged.'); }),
      editReply: vi.fn(async () => {}),
      reply: vi.fn(async () => {}),
      followUp: vi.fn(async () => {}),
    };
    const update = vi.fn(async () => {});
    const steps: unknown[] = [
      { customId: 'orientation:start-over', update },
      { customId: 'orientation:rules', update },
      { customId: 'orientation:age', update },
      { isStringSelectMenu: () => true, customId: 'orientation:species', values: ['corvid'], deferUpdate: async () => {} },
      {
        isStringSelectMenu: () => false, isButton: () => true, customId: 'orientation:continue', showModal: async () => {},
        awaitModalSubmit: async ({ filter }: { filter: (i: unknown) => boolean }) => {
          // Only this wizard's form, in this server, from this player.
          expect(filter({ user: { id: 'u1' }, guildId: 'g1', customId: 'orientation:modal:i1' })).toBe(true);
          expect(filter({ user: { id: 'u1' }, guildId: 'g1', customId: 'orientation:modal:i0' })).toBe(false);
          expect(filter({ user: { id: 'u1' }, guildId: 'g2', customId: 'orientation:modal:i1' })).toBe(false);
          expect(filter({ user: { id: 'u1' }, guildId: 'g1', customId: 'orientation:modal' })).toBe(false);
          return sub;
        },
      },
    ];
    const prompt = { awaitMessageComponent: vi.fn(async () => steps.shift()) };
    const interaction = {
      id: 'i1',
      guildId: 'g1',
      user: { id: 'u1' },
      client: {
        channels: { fetch: vi.fn(async (id: string) => ({ far, spawn, t1: thread, t2: guestRoom } as Record<string, unknown>)[id] ?? null) },
        options: { intents: new IntentsBitField([GatewayIntentBits.MessageContent]) }, // the bot reads messages
      },
      guild: { members: { fetch: vi.fn(async () => ({ id: 'u1', setNickname: async () => { throw new Error('the owner cannot be renamed'); } })) } },
      reply: vi.fn(async () => {}),
      editReply: vi.fn(async () => {}),
      fetchReply: vi.fn(async () => prompt),
    };

    await runOrientation(interaction as unknown as ButtonInteraction);

    expect(getPlayer(db, 'u1')).toMatchObject({ character_name: 'Mira', species: 'corvid', current_location_id: 'spawn', pronouns: 'xe/xem' });
    expect(getBalance(db, 'u1')).toBe(1000);
    expect(db.prepare('SELECT thread_id FROM rooms').all()).toEqual([{ thread_id: 't2' }]);
    expect(order).toEqual(['form answered', 'old view revoked', 'thread deleted', 'left guest room']);
    expect(guestRoom.members.remove).toHaveBeenCalledWith('u1');
    expect(far.permissionOverwrites.delete).toHaveBeenCalledWith('u1');
    expect(spawn.permissionOverwrites.edit).toHaveBeenCalledWith('u1', { ViewChannel: true });
    expect(sub.reply).not.toHaveBeenCalled();
    expect((sub.editReply.mock.calls[0] as unknown as [{ content: string }])[0].content).toBe(
      "You've started over. Welcome, Mira.\n\nYou're in <#spawn>: go there to begin. Its pinned roster shows who's here; "
      + '`/move` takes you onward, `/map` shows the places you\'ve found, and `/character` shows your sheet.'
      // Character posts are on by default, and the player kept theirs on.
      + '\n\nYour messages in game channels are reposted as your character, and the narrator remembers them as part of the scene. Start one with `\\` to speak as yourself, or turn it off on `/character`.',
    );
  });
});
