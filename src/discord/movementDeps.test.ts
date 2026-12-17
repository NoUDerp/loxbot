import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { buildMovementDeps } from './movementDeps.js';
import { NARRATION_COLOR } from './aiIdentity.js';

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
    return { deps: buildMovementDeps(client, db), send };
  }

  it('sends a narratable line as a narration card, with pings blocked at the Discord level', async () => {
    const { deps, send } = setup();
    // Narration is on by default, so the line is queued, not awaited; with no AI client the static line goes out.
    await deps.announce('c1', '*Vael arrives.*', { kind: 'arrival', keep: ['Vael'] });
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({
      embeds: [{ color: NARRATION_COLOR, author: { name: 'The Curious' }, description: '*Vael arrives.*' }],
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

  it('leaves game-written lines without a hint able to mention players', async () => {
    const { deps, send } = setup();
    await deps.announce('c1', '<@42> is slain.');
    expect(send).toHaveBeenCalledWith('**The Curious** · <@42> is slain.');
  });
});
