import type { Client } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { ACTOR, NOW, buildWorld } from '../ai/doEval/world.js';
import type { MovementDeps } from '../types.js';
import { NARRATION_COLOR } from './aiIdentity.js';
import { afterAccuse, afterApprehend, afterCaughtStealing, afterPayFine, doHooks, type LawSinks } from './lawEffects.js';

function sinks() {
  const calls: string[] = [];
  const s: LawSinks = {
    setWantedRole: async (id, on) => { calls.push(`role ${id} ${on}`); },
    post: async (ch, c) => { calls.push(`post ${ch}: ${c.text} [${c.summary}] ping ${c.pings.join(',')}`); },
    modFeed: async (t) => { calls.push(`feed: ${t}`); },
  };
  return { s, calls };
}

describe('the law after-effects shared by the commands and /do', () => {
  it('a caught theft: the role, the signed line in the location channel, the mod feed', async () => {
    const db = buildWorld();
    const { s, calls } = sinks();
    await afterCaughtStealing(db, s, ACTOR, 'doran', 'main-complex');
    expect(calls).toEqual([
      'role kestrel true',
      'post main-complex: *Kestrel is caught trying to rob Doran!* [🚨 Kestrel is caught robbing Doran · Kestrel is now wanted] ping kestrel,doran',
      'feed: ⚠️ Theft: Kestrel (<@kestrel>) caught robbing Doran (<@doran>) at <#main-complex>.',
    ]);
  });

  it('a fine paid (/payfine and /do, 2026-12-18): the role comes off, then the mod feed; nothing posted', async () => {
    const db = buildWorld();
    const { s, calls } = sinks();
    await afterPayFine(db, s, ACTOR, { paidVictim: 30, paidSink: 70 });
    expect(calls).toEqual(['role kestrel false', 'feed: 💰 Fine paid: Kestrel (<@kestrel>) — 30 restitution, 70 to the state.']);
    const none = sinks();
    await afterPayFine(db, none.s, ACTOR, { paidSink: 100 });
    expect(none.calls[1]).toBe('feed: 💰 Fine paid: Kestrel (<@kestrel>) — 0 restitution, 100 to the state.');
  });

  it("an accusation: the target's role, the public line (in the location, or the command's own follow-up), the mod feed", async () => {
    const db = buildWorld();
    const { s, calls } = sinks();
    await afterAccuse(db, s, ACTOR, 'vael', 'main-complex');
    expect(calls).toEqual([
      'role vael true',
      'post main-complex: *Kestrel accuses Vael.* [⚖️ Kestrel accuses Vael · Vael is now wanted] ping kestrel,vael',
      'feed: 📣 Report: Kestrel (<@kestrel>) accuses Vael (<@vael>) at <#main-complex> — now wanted.',
    ]);
    const followed: string[] = [];
    await afterAccuse(db, sinks().s, ACTOR, 'vael', 'main-complex', async (c) => { followed.push(`${c.text} [${c.summary}]`); });
    expect(followed).toEqual(['*Kestrel accuses Vael.* [⚖️ Kestrel accuses Vael · Vael is now wanted]']);
  });

  it('an apprehension: the views swap, the role comes off, the announcement and the rosters, the mod feed', async () => {
    const db = buildWorld();
    const { s, calls } = sinks();
    const movement: MovementDeps = {
      db, now: () => NOW,
      grantView: async (u, l) => { calls.push(`grant ${u} ${l}`); },
      revokeView: async (u, l) => { calls.push(`revoke ${u} ${l}`); },
      announce: async (ch, m) => { calls.push(`announce ${ch}: ${m}`); },
      refreshPresence: async (l) => { calls.push(`roster ${l}`); },
      schedule: () => {}, cancel: () => {},
    };
    await afterApprehend(db, s, movement, ACTOR, 'doran', { fromLocationId: 'main-complex', respawnLocationId: 'living-quarters' });
    expect(calls).toEqual([
      'revoke doran main-complex', 'grant doran living-quarters', 'role doran false',
      'post main-complex: *Kestrel apprehends the wanted Doran. Their corpse remains where they fell.* [⚖️ Kestrel apprehends Doran · their remains stay here] ping kestrel',
      'roster main-complex', 'roster living-quarters',
      'feed: ⚖️ Apprehend: Kestrel (<@kestrel>) took down Doran (<@doran>) at <#main-complex>.',
    ]);
  });

  it("asks a trade's other player in the location channel, pinging only them; 👍 is yes, no channel can't be asked", async () => {
    const db = buildWorld();
    const sent: { content: string; allowedMentions: unknown }[] = [];
    const message = {
      react: async () => {}, edit: async () => {}, delete: async () => {},
      createReactionCollector: () => {
        const on: Record<string, (r: { emoji: { name: string } }, u: { id: string }) => void> = {};
        setTimeout(() => { on.collect?.({ emoji: { name: '👎' } }, { id: 'vael' }); on.collect?.({ emoji: { name: '👍' } }, { id: 'doran' }); }, 0);
        return { on: (e: string, f: (r: { emoji: { name: string } }, u: { id: string }) => void) => { on[e] = f; }, stop: () => {} };
      },
    };
    const channel = { isSendable: () => true, send: async (p: { content: string; allowedMentions: unknown }) => { sent.push(p); return message; } };
    const client = { channels: { fetch: async (id: string) => (id === 'main-complex' ? channel : null) } } as unknown as Client;
    const hooks = doHooks(client, null, db, {} as MovementDeps, sinks().s);
    expect(await hooks.askOther('doran', 'main-complex', 'Kestrel offers **Ferrite Ore** for your **Ration Bar**. Accept?', 1000)).toBe('yes');
    // The question in the text, its 👍/👎 on a card (2026-12-30, the review).
    expect(sent).toEqual([{ content: '<@doran> Kestrel offers **Ferrite Ore** for your **Ration Bar**. Accept?', embeds: [{ color: NARRATION_COLOR, description: '👍 Yes · 👎 No' }], allowedMentions: { users: ['doran'] } }]);
    // Where the bot may not post cards, the plain question as before (2026-12-30).
    Object.assign(channel, { guild: { members: { me: {} } }, permissionsFor: () => ({ has: () => false }) });
    expect(await hooks.askOther('doran', 'main-complex', 'Accept?', 1000)).toBe('yes');
    expect(sent[1]).toEqual({ content: '<@doran> Accept?', embeds: [], allowedMentions: { users: ['doran'] } });
    expect(await hooks.askOther('doran', 'nowhere', 'q', 1000)).toBe('unavailable');
  });

  it('a trade question withdrawn by a newer /do: deleted, and read as expired (2026-12-21)', async () => {
    const db = buildWorld();
    let deleted = false;
    const message = {
      react: async () => {}, edit: async () => {}, delete: async () => { deleted = true; },
      createReactionCollector: () => ({ on: () => {}, stop: () => {} }),
    };
    const channel = { isSendable: () => true, send: async () => message };
    const client = { channels: { fetch: async () => channel } } as unknown as Client;
    const hooks = doHooks(client, null, db, {} as MovementDeps, sinks().s);
    const stop = new AbortController();
    const pending = hooks.askOther('doran', 'main-complex', 'Accept?', 120_000, stop.signal);
    await new Promise((r) => setTimeout(r, 0));
    stop.abort();
    expect(await pending).toBe('timeout');
    expect(deleted).toBe(true);
  });

  it("/do's accusation is announced where the two are, a room's thread in a room; the mod feed still names the place (review, 2026-12-20)", async () => {
    const db = buildWorld();
    const { s, calls } = sinks();
    const hooks = doHooks({} as Client, null, db, {} as MovementDeps, s);
    await hooks.accused(ACTOR, 'vael', 'main-complex', 't-den');
    expect(calls).toEqual([
      'role vael true',
      'post t-den: *Kestrel accuses Vael.* [⚖️ Kestrel accuses Vael · Vael is now wanted] ping kestrel,vael',
      'feed: 📣 Report: Kestrel (<@kestrel>) accuses Vael (<@vael>) at <#main-complex> — now wanted.',
    ]);
  });
});

describe('the real law sink (review, 2026-12-28)', () => {
  it('posts a card with its icon line, pinging only the people on it', async () => {
    const { discordLawSinks } = await import('./lawEffects.js');
    const { vi } = await import('vitest');
    const db = buildWorld();
    const send = vi.fn(async () => ({ id: 'l1', channelId: 'main-complex' }));
    const client = { channels: { fetch: vi.fn(async () => ({ isSendable: () => true, send })) } };
    await discordLawSinks(client as never, null, db).post('main-complex', { text: '*Kestrel accuses Vael.*', summary: '⚖️ Kestrel accuses Vael · Vael is now wanted', pings: ['kestrel', 'vael'] });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      content: '<@kestrel> <@vael>',
      allowedMentions: { users: ['kestrel', 'vael'] },
      embeds: [expect.objectContaining({ description: '**⚖️ Kestrel accuses Vael · Vael is now wanted**\n*Kestrel accuses Vael.*' })],
    }));
  });
});
