import Database from 'better-sqlite3';
import { MessageFlags } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, getCharacterProfile, getPlayer } from '../db/repositories/players.js';
import { upsertLocation } from '../db/repositories/locations.js';

vi.mock('./profileCheck.js', () => ({ narratorNote: async () => 'before', checkProfileAfterSave: async () => 'after' }));
const { editDetails } = await import('./characterForm.js');

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'bar', planet: 'retaw', place: 'bar', name: 'bar', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'human', locationId: 'bar', now: 0 });
  return db;
}

function press(fields: Record<string, string>) {
  const sub = {
    customId: '', fields: { getTextInputValue: (f: string) => fields[f] ?? '' }, isFromMessage: () => true,
    update: vi.fn(async () => {}), editReply: vi.fn(async () => {}), reply: vi.fn(async () => {}),
  };
  const btn = {
    id: 'press1', customId: 'profile:details', user: { id: 'u1' },
    showModal: vi.fn(async (m: { toJSON(): { custom_id: string } }) => { sub.customId = m.toJSON().custom_id; }),
    awaitModalSubmit: vi.fn(async (o: { filter: (s: typeof sub & { user: { id: string } }) => boolean }) => {
      const s = { ...sub, user: { id: 'u1' } };
      if (!o.filter(s)) throw new Error('time');
      return s;
    }),
    reply: vi.fn(async () => {}),
  };
  return { btn, sub };
}

describe('editDetails — the Edit Character form, shared by /character and /profile (2026-12-17)', () => {
  it('opens its own form for this press, saves it, and redraws the message, then again after the bio check', async () => {
    const db = world();
    const { btn, sub } = press({ name: 'Vael Tor', pronouns: 'she/her', bio: 'A tall quiet wanderer.', portrait: '' });
    const view = vi.fn((note: string | null) => ({ embeds: [], components: [], note }) as never);
    await editDetails(btn as never, db, view);
    expect(sub.customId).toBe('profile:details:form:press1');
    expect(getPlayer(db, 'u1')?.character_name).toBe('Vael Tor');
    expect(getCharacterProfile(db, 'u1')).toMatchObject({ pronouns: 'she/her', bio: 'A tall quiet wanderer.' });
    expect(view.mock.calls.map((c) => c[0])).toEqual(['before', 'after']);
    expect(sub.update).toHaveBeenCalledTimes(1);
    expect(sub.editReply).toHaveBeenCalledTimes(1);
  });

  it('says why, privately, and keeps the sheet when the form is refused', async () => {
    const db = world();
    const { btn, sub } = press({ name: '', pronouns: '', bio: '', portrait: '' });
    await editDetails(btn as never, db, () => ({ embeds: [], components: [] }));
    expect(sub.reply).toHaveBeenCalledWith(expect.objectContaining({ flags: MessageFlags.Ephemeral }));
    expect(sub.update).not.toHaveBeenCalled();
    expect(getPlayer(db, 'u1')?.character_name).toBe('Vael');
  });
});
