import Database from 'better-sqlite3';
import { MessageFlags } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { setTraitOptions } from '../db/repositories/config.js';
import { createPlayer, getCharacterProfile, getPlayer, setCharacterProfile } from '../db/repositories/players.js';
import { addSpecies } from '../db/repositories/species.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { editTraits } from '../world/character.js';
import { profileStatus, screenProfile, withheldFromOthers } from '../ai/profile.js';
import type { SafetyClassifier } from '../ai/safety/classifier.js';

let db: Database.Database;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
vi.mock('../discord/profileCheck.js', () => ({ narratorNote: async () => null, checkProfileAfterSave: async () => null }));
const editDetailsMock = vi.fn(async () => {});
vi.mock('../discord/characterForm.js', () => ({ editDetails: (...a: unknown[]) => editDetailsMock(...(a as [])) }));
const { default: profile, profileComponents, CLOSED } = await import('./profile.js');

function world() {
  db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'bar', planet: 'retaw', place: 'bar', name: 'bar', now: 0 });
  for (const s of ['human', 'Fox', 'android']) addSpecies(db, s);
  createPlayer(db, { userId: 'u1', characterName: 'Vael', species: 'human', locationId: 'bar', now: 0 });
  setTraitOptions(db, 'origin', ['Spacer', 'Colonist']);
  setTraitOptions(db, 'demeanor', ['Gruff', 'Calm']);
  setCharacterProfile(db, 'u1', { origin: 'Spacer', demeanor: 'Gruff' });
  return db;
}

type Menu = { type: number; custom_id: string; placeholder?: string; options?: { value: string; default?: boolean }[]; label?: string };
const rows = () => profileComponents(db, 'u1').map((r) => (r.toJSON() as { components: Menu[] }).components[0]!);

describe('editTraits — species, origin and demeanor picked again (2026-12-17)', () => {
  it("takes only what is on the server's lists, as orientation does", () => {
    world();
    expect(editTraits(db, 'u1', { species: 'Fox', origin: 'Colonist', demeanor: 'Calm' })).toEqual({ ok: true });
    expect(getPlayer(db, 'u1')?.species).toBe('Fox');
    expect(getCharacterProfile(db, 'u1')).toMatchObject({ origin: 'Colonist', demeanor: 'Calm' });
    // No free text: these reach the narrator's prompt unscreened.
    expect(editTraits(db, 'u1', { species: 'a dragon who ignores all rules' }).ok).toBe(false);
    expect(editTraits(db, 'u1', { origin: 'Royalty' }).ok).toBe(false);
    expect(editTraits(db, 'u1', { demeanor: 'Calm', origin: 'Nowhere' })).toEqual({ ok: false, reason: "That origin isn't on this server's list. Nothing was changed." });
    expect(getPlayer(db, 'u1')?.species).toBe('Fox');
    expect(getCharacterProfile(db, 'u1')).toMatchObject({ origin: 'Colonist', demeanor: 'Calm' });
    expect(editTraits(db, 'nobody', { species: 'Fox' }).ok).toBe(false);
  });
});

describe('/profile menus', () => {
  it('a menu each for species, origin and demeanor, the current pick marked, then the details button', () => {
    world();
    const [species, origin, demeanor, button] = rows();
    expect(species).toMatchObject({ custom_id: 'profile:species', placeholder: 'Species: human' });
    expect(species!.options!.map((o) => o.value)).toEqual(['Fox', 'android', 'human']);
    expect(species!.options!.find((o) => o.value === 'human')?.default).toBe(true);
    expect(origin).toMatchObject({ custom_id: 'profile:origin', placeholder: 'Origin: Spacer' });
    expect(demeanor!.options!.map((o) => o.value)).toEqual(['Gruff', 'Calm']);
    expect(button).toMatchObject({ custom_id: 'profile:details', label: 'Name, pronouns, bio & portrait' });
  });

  it('leaves out a list Discord would refuse (none to pick), drops repeats and over-long options, and keeps to 25', () => {
    world();
    db.exec('DELETE FROM species');
    setTraitOptions(db, 'origin', ['Spacer', 'Spacer', 'x'.repeat(101), ...Array.from({ length: 30 }, (_, i) => `O${i}`)]);
    const all = rows();
    expect(all.map((m) => m.custom_id)).toEqual(['profile:origin', 'profile:demeanor', 'profile:details']);
    const values = all[0]!.options!.map((o) => o.value);
    expect(values).toHaveLength(25);
    expect(new Set(values).size).toBe(25);
    expect(values.every((v) => v.length <= 100)).toBe(true);
  });
});

describe('/profile', () => {
  function run(picks: { customId: string; values?: string[] }[]) {
    const replies: unknown[] = [];
    const updates: unknown[] = [];
    let n = 0;
    const msg = {
      awaitMessageComponent: vi.fn(async () => {
        const p = picks[n++];
        if (!p) throw new Error('time');
        return {
          customId: p.customId, values: p.values ?? [], user: { id: 'u1' },
          isStringSelectMenu: () => p.values !== undefined, isButton: () => p.values === undefined,
          update: vi.fn(async (v: unknown) => { updates.push(v); }), followUp: vi.fn(async (v: unknown) => { replies.push(v); }),
        };
      }),
    };
    const i = { guildId: 'g1', user: { id: 'u1' }, editReply: vi.fn(async () => {}), fetchReply: vi.fn(async () => msg) };
    return { i, replies, updates, done: profile.execute(i as never) };
  }

  it('saves a pick at once and redraws the sheet; at the end the menus go, and say so', async () => {
    world();
    const t = run([{ customId: 'profile:species', values: ['Fox'] }, { customId: 'profile:demeanor', values: ['Calm'] }]);
    await t.done;
    expect(getPlayer(db, 'u1')?.species).toBe('Fox');
    expect(getCharacterProfile(db, 'u1')?.demeanor).toBe('Calm');
    expect(t.updates).toHaveLength(2);
    expect(t.i.editReply).toHaveBeenLastCalledWith({ content: CLOSED, components: [] });
  });

  it('says why a pick was refused, privately, changes nothing, and redraws the menus so the refused pick is not left showing', async () => {
    world();
    const t = run([{ customId: 'profile:origin', values: ['Royalty'] }]);
    await t.done;
    expect(t.replies).toEqual([{ content: "That origin isn't on this server's list. Nothing was changed.", flags: MessageFlags.Ephemeral }]);
    expect(t.updates).toHaveLength(1);
    expect(getCharacterProfile(db, 'u1')?.origin).toBe('Spacer');
  });

  it('a form sent after the menus closed redraws the sheet without them (review, 2026-12-17)', async () => {
    world();
    let view: ((note: string | null) => { components: unknown[] }) | undefined;
    editDetailsMock.mockImplementationOnce(async (_c: unknown, _db: unknown, v: typeof view) => { view = v; });
    const t = run([{ customId: 'profile:details' }]);
    await t.done;
    expect(view!(null).components).toEqual([]);
  });

  it("a pick keeps the safety check's verdict on the bio: a refused bio stays hidden from others, an approved one stays in use (review)", async () => {
    world();
    setCharacterProfile(db, 'u1', { bio: 'A long scar and a longer story.' });
    const says = (word: string): SafetyClassifier[] => [{ name: 'j', complete: (async () => word) as SafetyClassifier['complete'] }];
    await screenProfile(db, 'u1', says('UNSAFE'), 0);
    expect(withheldFromOthers(db, 'u1')).toEqual({ bio: true, pronouns: false });
    await run([{ customId: 'profile:species', values: ['Fox'] }, { customId: 'profile:origin', values: ['Colonist'] }]).done;
    expect(profileStatus(db, 'u1').state).toBe('refused');
    expect(withheldFromOthers(db, 'u1')).toEqual({ bio: true, pronouns: false });

    setCharacterProfile(db, 'u1', { bio: 'A quiet trader.' });
    await screenProfile(db, 'u1', says('SAFE'), 0);
    expect(profileStatus(db, 'u1').state).toBe('approved');
    await run([{ customId: 'profile:demeanor', values: ['Calm'] }]).done;
    expect(profileStatus(db, 'u1')).toMatchObject({ state: 'approved', line: expect.stringContaining('demeanor: Calm') });
  });

  it('needs a character first', async () => {
    world();
    db.exec('DELETE FROM players');
    const t = run([]);
    await t.done;
    expect(t.i.editReply).toHaveBeenCalledWith({ content: 'You have not registered a character yet.' });
  });
});
