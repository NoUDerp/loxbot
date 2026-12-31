import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createRoom } from '../db/repositories/rooms.js';
import { recordSceneLine, unfoldedRows } from '../db/repositories/sceneLines.js';
import { getStoryNotes, saveStoryNotes, setWorldEvent, worldEventsExcept } from '../db/repositories/storyNotes.js';
import type { Completer, SafetyClassifier } from '../ai/llmClient.js';
import { createPlayer } from '../db/repositories/players.js';
import { answerStoryForm, clearStory, saveGmStory, showStory, storyEditModal } from '../discord/storyAdmin.js';

/** Story memory (2026-12-27): `/ai story show`, `edit` and `clear`. */
const NOW = Date.UTC(2026, 11, 28, 12);
function world() {
  const db = new Database(':memory:');
  applySchema(db);
  return db;
}
const judge = (unsafe = false): SafetyClassifier[] => [{ name: 'j', complete: (async () => (unsafe ? 'UNSAFE: hate' : 'SAFE')) as Completer }];

describe('/ai story show', () => {
  it("a place's notes, when and by whom, and its world line", () => {
    const db = world();
    expect(showStory(db, 'dock')).toBe('No story notes for <#dock> yet.');
    saveStoryNotes(db, 'dock', ['Kes found a map.', 'A storm passed.'], 'ai', NOW);
    setWorldEvent(db, 'dock', 'A map turned up at the dock.', NOW);
    expect(showStory(db, 'dock')).toBe([
      `**Story notes for <#dock>** · updated <t:${NOW / 1000}:R> by the narrator`,
      '- Kes found a map.',
      '- A storm passed.',
      'World line: A map turned up at the dock.',
    ].join('\n'));
    saveStoryNotes(db, 'dock', ['Edited.'], 'gm-1', NOW);
    expect(showStory(db, 'dock')).toContain('by <@gm-1>');
  });

  it("shows a character's name as typed, never as formatting (review, 2026-12-30)", () => {
    const db = world();
    createPlayer(db, { userId: 'u1', characterName: 'Ka_e', species: 's', locationId: 'dock', now: 0 });
    saveStoryNotes(db, 'dock', ['Ka_e found a map.'], 'ai', NOW);
    setWorldEvent(db, 'dock', 'Ka_e turned up at the dock.', NOW);
    expect(showStory(db, 'dock')).toContain('- Ka\\_e found a map.\nWorld line: Ka\\_e turned up at the dock.');
    expect(showStory(db, null)).toContain('<#dock>: Ka\\_e turned up at the dock.');
  });

  it("shows an item or a place in the notes as typed too (fifth review, 2026-12-30)", () => {
    const db = world();
    saveStoryNotes(db, 'dock', ['Ferro_Ore and Iron_Bar turned up.'], 'ai', NOW);
    expect(showStory(db, 'dock')).toContain('\n- Ferro\\_Ore and Iron\\_Bar turned up.');
  });

  it('long escaped notes still fit, with room to spare, the world line kept and no escape cut in half (sixth review, 2026-12-31)', () => {
    const db = world();
    const point = '_a_b_c_d_e_f_g_h_i_j_k_l_m_n_o_p_q_r_s_t_u_v_w_x_y_z_'.repeat(3).slice(0, 180); // 180 typed, ~360 shown
    saveStoryNotes(db, 'dock', Array.from({ length: 8 }, () => point), 'ai', NOW);
    setWorldEvent(db, 'dock', 'A storm passed the Ka_e dock.', NOW);
    for (let room = 1500; room <= 1990; room += 5) {
      const shown = showStory(db, 'dock', room);
      expect(shown.length).toBeLessThanOrEqual(room);
      expect(shown.endsWith('World line: A storm passed the Ka\\_e dock.')).toBe(true);
      for (const m of shown.matchAll(/(\\*)…/g)) expect(m[1].length % 2).toBe(0);
    }
    for (let i = 0; i < 60; i++) setWorldEvent(db, `p${i}`, point, NOW + i);
    const all = showStory(db, null);
    expect(all.length).toBeLessThanOrEqual(1990);
    expect(all.endsWith('…')).toBe(true); // the line that doesn't fit, cut where it stops (seventh review)
    for (const m of all.matchAll(/(\\*)…/g)) expect(m[1].length % 2).toBe(0);
  });

  it('a point too big for the room: as much of it as fits, and never past the room (seventh review, 2026-12-31)', () => {
    const db = world();
    saveStoryNotes(db, 'dock', ['_'.repeat(1500)], 'ai', NOW); // 3000 shown
    setWorldEvent(db, 'dock', 'A storm passed.', NOW);
    for (const room of [1990, 1958, 400]) {
      const shown = showStory(db, 'dock', room);
      expect(shown.length).toBeLessThanOrEqual(room);
      expect(shown).toMatch(/\n- (\\_)+…\nWorld line: A storm passed\.$/);
    }
    expect(showStory(db, 'dock', 60).length).toBeLessThanOrEqual(60); // even past the heading
  });

  it("without a place: every place's world line, newest first", () => {
    const db = world();
    expect(showStory(db, null)).toBe('No world events yet.');
    setWorldEvent(db, 'a', 'First.', NOW);
    setWorldEvent(db, 'b', 'Second.', NOW + 1);
    expect(showStory(db, null)).toBe('**World events**, newest first:\n- <#b>: Second.\n- <#a>: First.');
  });
});

describe('/ai story edit (saveGmStory)', () => {
  it('saves the notes and world line as the GM, and marks the unfolded lines folded', async () => {
    const db = world();
    recordSceneLine(db, { channelId: 'dock', messageId: 'm1', text: 'Kes waves.', at: NOW });
    const reply = await saveGmStory(db, 'dock', '- Kes found a map.\n\n• A storm passed.', 'A map turned up.', 'gm-1', judge(), NOW);
    expect(reply).toBe('Saved the story notes for <#dock> (2 points) and its world line.');
    expect(getStoryNotes(db, 'dock')).toMatchObject({ notes: ['Kes found a map.', 'A storm passed.'], updatedBy: 'gm-1' });
    expect(worldEventsExcept(db, 'x')).toEqual([{ channelId: 'dock', line: 'A map turned up.', at: NOW }]);
    expect(unfoldedRows(db, 'dock', 5)).toEqual([]);
    expect(await saveGmStory(db, 'dock', 'Only notes now.', '', 'gm-1', judge(), NOW)).toBe('Saved the story notes for <#dock> (1 point); it has no world line.');
    expect(worldEventsExcept(db, 'x')).toEqual([]);
    expect(await saveGmStory(db, 'dock', '', '', 'gm-1', judge(), NOW)).toBe('Cleared the story notes and world line for <#dock>. Its recent lines stay.');
    expect(getStoryNotes(db, 'dock')).toBeNull();
  });

  it("a non-English server's edit and a character's own name pass the checks (review)", async () => {
    const db = world();
    const { createPlayer } = await import('../db/repositories/players.js');
    const { setServerLanguage } = await import('../ai/style.js');
    createPlayer(db, { userId: 'u-c', characterName: 'Claude', species: 'otter', locationId: 'dock', now: 0 });
    setServerLanguage(db, 'Spanish');
    expect(await saveGmStory(db, 'dock', 'El zorro se llama Kes.\nClaude saludó.', '', 'gm-1', judge(), NOW)).toMatch(/^Saved/);
  });

  it('refuses more than 8 points or 120 words, a world line for a private room, an unsafe edit, or no safety check', async () => {
    const db = world();
    createRoom(db, { threadId: 'den', locationId: 'dock', ownerId: 'u1', name: 'Den' });
    const nine = Array.from({ length: 9 }, (_, i) => `Point ${'abcdefghi'[i]}.`).join('\n');
    expect(await saveGmStory(db, 'dock', nine, '', 'gm-1', judge(), NOW)).toBe('At most 8 points, one per line: that has 9. Nothing was saved.');
    expect(await saveGmStory(db, 'dock', 'word '.repeat(121), '', 'gm-1', judge(), NOW)).toBe('At most 120 words: that has 121. Nothing was saved.');
    expect(await saveGmStory(db, 'den', 'A lamp fell.', 'Rumour.', 'gm-1', judge(), NOW)).toBe('A private room never gives a world line: leave it empty. Nothing was saved.');
    expect(await saveGmStory(db, 'dock', 'Something hateful.', '', 'gm-1', judge(true), NOW)).toMatch(/^That wasn't saved: the safety check refused it \(/);
    expect(await saveGmStory(db, 'dock', 'Fine.', '', 'gm-1', [], NOW)).toBe("The safety check isn't available right now, so nothing was saved.");
    expect(getStoryNotes(db, 'dock')).toBeNull();
    expect(await saveGmStory(db, 'den', 'A lamp fell.', '', 'gm-1', judge(), NOW)).toBe('Saved the story notes for <#den> (1 point); a private room has no world line.');
  });
});

describe('the edit form (review)', () => {
  it("answers within Discord's 3 seconds: deferred first, then the result", async () => {
    const order: string[] = [];
    const form = {
      deferReply: async () => { order.push('defer'); },
      editReply: async (o: { content: string }) => { order.push(`edit: ${o.content}`); },
    };
    await answerStoryForm(form as never, async () => { order.push('save'); return 'Saved.'; });
    expect(order).toEqual(['defer', 'save', 'edit: Saved.']);
  });

  it('opens with notes as long as a fold may save (1,500 characters), as in a language without spaces', () => {
    const db = world();
    saveStoryNotes(db, 'dock', Array.from({ length: 7 }, () => '狐'.repeat(200)), 'ai', NOW);
    const json = storyEditModal(db, 'dock', 'f1').toJSON() as unknown as { components: { components: { value?: string; max_length?: number }[] }[] };
    expect(json.components[0].components[0]).toMatchObject({ max_length: 1500 });
    expect(json.components[0].components[0].value).toHaveLength(1406);
  });
});

describe('/ai story clear', () => {
  it('clears one place, or everything', () => {
    const db = world();
    saveStoryNotes(db, 'a', ['A.'], 'ai', NOW);
    saveStoryNotes(db, 'b', ['B.'], 'ai', NOW);
    setWorldEvent(db, 'b', 'B happened.', NOW);
    expect(clearStory(db, 'a')).toBe('Cleared the story notes and world line for <#a>. Its recent lines stay.');
    expect([getStoryNotes(db, 'a'), getStoryNotes(db, 'b')?.notes]).toEqual([null, ['B.']]);
    expect(clearStory(db, null)).toBe("Cleared every place's story notes and the world events. Recent lines stay.");
    expect([getStoryNotes(db, 'b'), worldEventsExcept(db, 'x')]).toEqual([null, []]);
  });
});

describe('the /ai story command', () => {
  it('has show, edit and clear, taking a text channel or a thread; edit needs the place', async () => {
    const ai = (await import('./ai.js')).default;
    type Opt = { name: string; type: number; required?: boolean; channel_types?: number[]; options?: Opt[] };
    const story = (ai.data.toJSON() as unknown as { options: Opt[] }).options.find((o) => o.name === 'story')!;
    expect(story.options!.map((o) => o.name)).toEqual(['show', 'edit', 'clear']);
    const place = (sub: string) => story.options!.find((o) => o.name === sub)!.options!.find((o) => o.name === 'place')!;
    expect(place('edit')).toMatchObject({ required: true, channel_types: [0, 11, 12] });
    expect(place('show').required).toBeFalsy();
    expect(place('clear').required).toBeFalsy();
  });
});
