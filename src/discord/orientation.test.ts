import Database from 'better-sqlite3';
import { ChannelType, type ButtonInteraction, type Client } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { addSpecies } from '../db/repositories/species.js';
import { getOrientationButton, setSpawnLocationId } from '../db/repositories/config.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { getPlayer } from '../db/repositories/players.js';
import { registerCharacter } from '../commands/register.js';
import { START_OVER_COOLDOWN_MS } from '../world/startOver.js';

let db: Database.Database;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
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
    registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: Date.now() - START_OVER_COOLDOWN_MS - 1 }, () => 0);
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
    registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: Date.now() - START_OVER_COOLDOWN_MS - 1 }, () => 0);
    const { interaction, run } = pressBegin(null);
    await run();
    expect(interaction.editReply).toHaveBeenCalledWith({ content: 'You keep **Loxen**. Nothing changed.', components: [] });
  });

  it('is told why when starting over is not allowed yet, with no prompt', async () => {
    registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: Date.now() }, () => 0);
    const { interaction, run } = pressBegin('orientation:start-over');
    await run();
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    expect((interaction.reply.mock.calls[0] as unknown as [{ content: string }])[0].content)
      .toMatch(/^You already have a character, \*\*Loxen\*\*\. You can't start over from scratch right now: a character can start over 7 days after it was made \(7 more days\)\.$/);
    expect(interaction.fetchReply).not.toHaveBeenCalled();
  });

  it('confirming moves the same message on to the rules, and the character stays until the form is sent', async () => {
    registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: Date.now() - START_OVER_COOLDOWN_MS - 1 }, () => 0);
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
