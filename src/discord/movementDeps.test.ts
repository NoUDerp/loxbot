import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { buildMovementDeps } from './movementDeps.js';
import { NARRATION_COLOR } from './aiIdentity.js';
import { setConfig } from '../db/repositories/config.js';
import { postNarrated } from './narratedLine.js';

// The real one, except where a test stands in a narrated line.
vi.mock('./narratedLine.js', async (original) => {
  const real = await original<typeof import('./narratedLine.js')>();
  return { ...real, postNarrated: vi.fn(real.postNarrated) };
});

describe('buildMovementDeps timer registry', () => {
  it('runs a scheduled callback, and cancel stops it', () => {
    vi.useFakeTimers();
    const db = new Database(':memory:');
    applySchema(db);
    const client = { channels: { fetch: vi.fn() }, users: { fetch: vi.fn() } } as never;
    const deps = buildMovementDeps(client, db);

    const ran = vi.fn();
    deps.schedule('u1', 1000, ran);
    deps.cancel('u1');
    vi.advanceTimersByTime(2000);
    expect(ran).not.toHaveBeenCalled();

    const ran2 = vi.fn();
    deps.schedule('u2', 1000, ran2);
    vi.advanceTimersByTime(2000);
    expect(ran2).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

describe('buildMovementDeps announce', () => {
  function setup(embedLinks: boolean | null = null) {
    const db = new Database(':memory:');
    applySchema(db);
    const send = vi.fn<(payload: unknown) => Promise<object>>(async () => ({}));
    const me = { id: 'bot' };
    const channel = {
      isSendable: () => true, send,
      ...(embedLinks === null ? {} : { guild: { members: { me } }, permissionsFor: () => ({ has: () => embedLinks }) }),
    };
    const client = { channels: { fetch: vi.fn(async () => channel) }, users: { fetch: vi.fn() } } as never;
    return { deps: buildMovementDeps(client, db), send, db };
  }

  it('sends a narratable line as a narration card, with pings blocked at the Discord level', async () => {
    const { deps, send } = setup();
    // Narration is on by default, so the line is queued, not awaited; with no AI client the static line goes out.
    await deps.announce('c1', '*Vael arrives.*', { kind: 'arrival', keep: ['Vael'] });
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: '*Vael arrives.*' }],
      allowedMentions: { parse: [] },
    }));
  });

  it("sends the signed line instead where the bot can't embed links", async () => {
    const { deps, send } = setup(false);
    await deps.announce('c2', '*Vael arrives.*', { kind: 'arrival', keep: ['Vael'] });
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({
      content: '**The Curious** · *Vael arrives.*',
      allowedMentions: { parse: [] },
    }));
  });

  it("posts the hint's plain line, names escaped, when the line isn't narrated (2026-12-21)", async () => {
    const { deps, send } = setup();
    // No AI client: the static line stands in, and the escaped one is posted.
    await deps.announce('c3', '**Kes** arrives.*', { kind: 'arrival', keep: ['*Kes'], plain: '*\\*Kes arrives.*' });
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({
      embeds: [{ color: NARRATION_COLOR, description: '*\\*Kes arrives.*' }],
      allowedMentions: { parse: [] },
    }));
  });

  it("narration off: the plain line too; a hint without one posts the line as given", async () => {
    const { deps, send, db } = setup();
    setConfig(db, 'narration_enabled', '0');
    await deps.announce('c4', '**Kes** arrives.*', { kind: 'arrival', keep: ['*Kes'], plain: '*\\*Kes arrives.*' });
    await deps.announce('c4', '*Vael arrives.*', { kind: 'arrival', keep: ['Vael'] });
    expect(send.mock.calls.map(([p]) => (p as { embeds: { description: string }[] }).embeds[0].description)).toEqual(['*\\*Kes arrives.*', '*Vael arrives.*']);
  });

  it('what changed goes on top of a narrated line, or of the plain line standing in (2026-12-21)', async () => {
    const { deps, send, db } = setup();
    setConfig(db, 'narration_enabled', '0');
    await deps.announce('c5', '*Vael arrives.*', { kind: 'arrival', keep: ['Vael'], plain: '*Vael arrives.*', summary: '📍 Vael arrives' });
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ embeds: [{ color: NARRATION_COLOR, description: '**📍 Vael arrives**\n*Vael arrives.*' }] }));
    // Narrated: the resolver's line, under the summary.
    setConfig(db, 'narration_enabled', '1');
    vi.mocked(postNarrated).mockImplementationOnce(async (_d, _c, _m, _h, post) => { await post('*Vael strides in out of the rain.*'); });
    await deps.announce('c5', '*Vael arrives.*', { kind: 'arrival', keep: ['Vael'], summary: '📍 Vael arrives' });
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ embeds: [{ color: NARRATION_COLOR, description: '**📍 Vael arrives**\n*Vael strides in out of the rain.*' }] }));
  });

  it('leaves game-written lines without a hint able to mention players', async () => {
    const { deps, send } = setup();
    await deps.announce('c1', '<@42> is slain.');
    expect(send).toHaveBeenCalledWith('**The Curious** · <@42> is slain.');
  });
});
