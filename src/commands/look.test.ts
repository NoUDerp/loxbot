import Database from 'better-sqlite3';
import type { ChatInputCommandInteraction } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer, setBalance, setCharacterProfile } from '../db/repositories/players.js';
import { addFamiliarity } from '../world/familiarity.js';
import { NARRATION_COLOR } from '../discord/aiIdentity.js';
import { runLook } from './look.js';

const NOW = Date.UTC(2026, 11, 17, 12);
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'retaw', place: 'dock', name: 'Dock', now: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'Derpy', species: 'human', locationId: 'dock', now: 0 });
  createPlayer(db, { userId: 'u2', characterName: 'Vael', species: 'corvid', locationId: 'dock', now: 0 });
  setCharacterProfile(db, 'u2', { pronouns: 'she/her', bio: 'A glossy black corvid.', portraitUrl: 'https://example.com/v.png' });
  setBalance(db, 'u2', 4321);
  return db;
}
/** How well `id` knows `other` (per pair since 2026-12-17). */
const knows = (db: Database.Database, id: string, other: string, points: number) => addFamiliarity(db, id, other, points);

function fake(who: string, sendable = true) {
  const send = vi.fn(async () => ({ id: 'm1' }));
  const channel = { isSendable: () => sendable, send };
  const interaction = {
    user: { id: 'u1' },
    options: { getString: () => who },
    client: { channels: { fetch: vi.fn(async () => channel) } },
    editReply: vi.fn(async () => {}),
  };
  return { interaction, send, reply: () => (interaction.editReply.mock.calls[0] as unknown as [{ content: string; embeds: { toJSON(): Record<string, unknown> }[] }])[0] };
}

describe('/look', () => {
  it('shows the profile privately, with how well you know them and the gain, and posts nothing when unnoticed', async () => {
    const db = world();
    const f = fake('u2');
    await runLook(f.interaction as unknown as ChatInputCommandInteraction, db, NOW);
    const r = f.reply();
    const card = r.embeds[0]!.toJSON() as { title: string; description: string; fields: { name: string; value: string }[]; thumbnail?: { url: string }; footer: { text: string } };
    expect(card.title).toBe('Vael');
    expect(card.description).toBe('A glossy black corvid.');
    expect(card.fields.find((x) => x.name === 'Pronouns')?.value).toBe('she/her');
    expect(card.thumbnail?.url).toBe('https://example.com/v.png');
    expect(card.footer.text).toMatch(/^You know Vael: 4 \(Stranger\) · \+4 from this look/);
    expect(card.fields.find((x) => x.name === 'What you notice')?.value).toBe("*Nothing more yet: you'll read more as you get to know them.*");
    expect(JSON.stringify(card)).not.toMatch(/4321|Credits|Mood/); // no private numbers
    expect(r.content).toBe('');
    expect(f.send).not.toHaveBeenCalled();
  });

  it('takes a typed name too, and refuses someone not here', async () => {
    const db = world();
    const f = fake('vael');
    await runLook(f.interaction as unknown as ChatInputCommandInteraction, db, NOW);
    expect((f.reply().embeds[0]!.toJSON() as { title: string }).title).toBe('Vael');
    const g = fake('Nobody');
    await runLook(g.interaction as unknown as ChatInputCommandInteraction, db, NOW);
    expect(g.reply()).toMatchObject({ content: "There's no one by that name here." });
    expect(g.reply().embeds).toBeUndefined();
    const me = fake('Derpy');
    await runLook(me.interaction as unknown as ChatInputCommandInteraction, db, NOW);
    expect(me.reply().content).toMatch(/\/character/);
  });

  it('when noticed in a channel the bot cannot post in, still tells the looker (and posts nothing)', async () => {
    const db = world();
    knows(db, 'u2', 'u1', 60);
    const f = fake('u2', false);
    await runLook(f.interaction as unknown as ChatInputCommandInteraction, db, NOW);
    expect(f.reply().content).toBe('**Vael** noticed you looking.');
    expect(f.send).not.toHaveBeenCalled();
  });

  it('when the target notices: tells the looker, and posts a card in the place, once an hour', async () => {
    const db = world();
    knows(db, 'u2', 'u1', 60);
    const f = fake('u2');
    await runLook(f.interaction as unknown as ChatInputCommandInteraction, db, NOW);
    expect(f.reply().content).toBe('**Vael** noticed you looking.');
    expect(f.send).toHaveBeenCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: '*Vael notices Derpy watching.*' }],
      allowedMentions: { parse: [] },
    });
    const again = fake('u2');
    await runLook(again.interaction as unknown as ChatInputCommandInteraction, db, NOW + 60_000);
    expect(again.reply().content).toBe('**Vael** noticed you looking.');
    expect(again.send).not.toHaveBeenCalled();
  });

  it('the footer says how well you know them now, with what this look added (2026-12-17)', async () => {
    const db = world();
    knows(db, 'u1', 'u2', 20);
    const f = fake('u2');
    await runLook(f.interaction as unknown as ChatInputCommandInteraction, db, NOW);
    const card = f.reply().embeds[0]!.toJSON() as { footer: { text: string } };
    expect(card.footer.text).toMatch(/^You know Vael: 24 \(Acquaintance\) · \+4 from this look/);
  });
});
