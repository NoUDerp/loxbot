import { describe, expect, it } from 'vitest';
import { setPlayerLocation } from '../../db/repositories/players.js';
import { ACTOR, NOW, buildWorld } from '../doEval/world.js';
import type { AiClients, Completer } from '../llmClient.js';
import { getNarrationUsage, setAiBlocked, setNarrationDailyCap, setNarrationEnabled, setNarrationPlayerHourly } from '../narration.js';
import { recordFlag, FLAGS_TO_PAUSE } from '../safety/strikes.js';
import { DO_COOLDOWN_MS, GATE_REPLIES, openDoGate, supersedeWaitingDo, withDoGate } from './gate.js';
import { TEMPLATES } from './prompts.js';

function clients(ready = true): AiClients {
  const c = (async () => null) as Completer;
  c.withTools = async () => ({ text: null, calls: [], moderated: false });
  c.ready = () => ready;
  return { narrator: c, safety: [{ name: 's', complete: c }] };
}
function world() {
  const db = buildWorld();
  setNarrationEnabled(db, true);
  return db;
}
const reply = (g: ReturnType<typeof openDoGate>) => (g.ok ? 'ok' : g.reply);

describe('openDoGate', () => {
  it('checks the server, the clients, the pause and the player, in that order', () => {
    const db = buildWorld();
    setNarrationEnabled(db, false);
    expect(reply(openDoGate(db, ACTOR, clients(), NOW))).toBe(GATE_REPLIES.off);
    setNarrationEnabled(db, true);
    expect(reply(openDoGate(db, ACTOR, null, NOW))).toBe(TEMPLATES.unavailable);
    expect(reply(openDoGate(db, ACTOR, clients(false), NOW))).toBe(TEMPLATES.unavailable);
    expect(reply(openDoGate(db, ACTOR, { ...clients(), safety: [] }, NOW))).toBe(TEMPLATES.unavailable);
    for (let i = 0; i < FLAGS_TO_PAUSE; i++) recordFlag(db, NOW);
    expect(reply(openDoGate(db, ACTOR, clients(), NOW))).toBe(GATE_REPLIES.paused);
    const fresh = world();
    expect(reply(openDoGate(fresh, 'stranger', clients(), NOW))).toBe(GATE_REPLIES.unregistered);
    setAiBlocked(fresh, ACTOR, true);
    expect(reply(openDoGate(fresh, ACTOR, clients(), NOW))).toBe(GATE_REPLIES.blocked);
    setAiBlocked(fresh, ACTOR, false);
    setPlayerLocation(fresh, ACTOR, null);
    expect(reply(openDoGate(fresh, ACTOR, clients(), NOW))).toBe(GATE_REPLIES.travelling);
  });

  it('allows one /do in flight, then a cooldown; the lock is released even when the run throws', async () => {
    const db = world();
    const g = openDoGate(db, ACTOR, clients(), NOW);
    expect(g.ok).toBe(true);
    expect(reply(openDoGate(db, ACTOR, clients(), NOW + DO_COOLDOWN_MS + 1))).toBe(TEMPLATES.busy);
    // Busy can be tried again at any time (review: a retry landing on "busy" lost the player's words).
    expect(openDoGate(db, ACTOR, clients(), NOW + DO_COOLDOWN_MS + 1)).toMatchObject({ ok: false, retryAt: NOW + DO_COOLDOWN_MS + 1 });
    await expect(withDoGate(g as Extract<typeof g, { ok: true }>, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(reply(openDoGate(db, ACTOR, clients(), NOW + 1000))).toBe(TEMPLATES.cooldown(14));
    // The wait says when it ends, so /do can offer to try again then (2026-12-17); "busy" doesn't.
    expect(openDoGate(db, ACTOR, clients(), NOW + 1000)).toEqual({ ok: false, reply: TEMPLATES.cooldown(14), retryAt: NOW + DO_COOLDOWN_MS });
    expect(openDoGate(db, ACTOR, clients(), NOW + DO_COOLDOWN_MS - 1)).toMatchObject({ ok: false, retryAt: NOW + DO_COOLDOWN_MS });
    expect(openDoGate(db, ACTOR, clients(), NOW + DO_COOLDOWN_MS).ok).toBe(true);
    // Another player isn't held up.
    expect(openDoGate(db, 'vael', clients(), NOW).ok).toBe(true);
  });

  it("says when it's busy, so /do can see whether the one in flight is only waiting (2026-12-21)", () => {
    const db = world();
    expect(openDoGate(db, ACTOR, clients(), NOW).ok).toBe(true);
    expect(openDoGate(db, ACTOR, clients(), NOW + DO_COOLDOWN_MS)).toMatchObject({ ok: false, busy: true });
    expect(openDoGate(db, ACTOR, clients(), NOW + 1000)).not.toHaveProperty('busy');
  });

  it('stops a /do only while it waits on an answer, and settles once its slot is free', async () => {
    const db = world();
    const g = openDoGate(db, ACTOR, clients(), NOW) as Extract<ReturnType<typeof openDoGate>, { ok: true }>;
    // Thinking or acting: nothing to stop.
    expect(supersedeWaitingDo(db, ACTOR, NOW + DO_COOLDOWN_MS)).toBeNull();
    let stopped = 0;
    const doneWaiting = g.waiting(() => { stopped++; });
    doneWaiting();
    expect(supersedeWaitingDo(db, ACTOR, NOW + DO_COOLDOWN_MS)).toBeNull(); // an answer came: waiting no more
    g.waiting(() => { stopped++; });
    const spent = getNarrationUsage(db, NOW).count;
    const freed = supersedeWaitingDo(db, ACTOR, NOW + DO_COOLDOWN_MS);
    expect(freed).not.toBeNull();
    expect(getNarrationUsage(db, NOW).count).toBe(spent); // the new /do spends when its gate opens, not here
    expect(stopped).toBe(1);
    expect(supersedeWaitingDo(db, ACTOR, NOW + DO_COOLDOWN_MS)).toBeNull(); // stopped once, not twice
    let settled = false;
    void freed!.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    g.release();
    await freed;
    expect(openDoGate(db, ACTOR, clients(), NOW + DO_COOLDOWN_MS).ok).toBe(true);
    expect(supersedeWaitingDo(db, 'vael', NOW)).toBeNull();
  });

  it("leaves the waiting /do alone when the new one couldn't run: its hourly share, or the day's, is spent (review)", () => {
    const db = world();
    setNarrationPlayerHourly(db, 1);
    const g = openDoGate(db, ACTOR, clients(), NOW) as Extract<ReturnType<typeof openDoGate>, { ok: true }>;
    let stopped = 0;
    g.waiting(() => { stopped++; });
    expect(supersedeWaitingDo(db, ACTOR, NOW + DO_COOLDOWN_MS)).toBe('limit');
    expect(stopped).toBe(0);
    const capped = world();
    setNarrationDailyCap(capped, 4); // a share of 1 per player
    const h = openDoGate(capped, ACTOR, clients(), NOW) as Extract<ReturnType<typeof openDoGate>, { ok: true }>;
    h.waiting(() => { stopped++; });
    expect(supersedeWaitingDo(capped, ACTOR, NOW + DO_COOLDOWN_MS)).toBe('limit');
    expect(stopped).toBe(0);
    const usage = getNarrationUsage(capped, NOW).count;
    expect(supersedeWaitingDo(capped, ACTOR, NOW + DO_COOLDOWN_MS)).toBe('limit');
    expect(getNarrationUsage(capped, NOW).count).toBe(usage); // a look, never a spend
  });

  it('spends one unit of the narration counters, and stops at the hourly quota or the daily share', () => {
    const db = world();
    setNarrationPlayerHourly(db, 1);
    const g = openDoGate(db, ACTOR, clients(), NOW);
    expect(g.ok).toBe(true);
    if (g.ok) g.release();
    expect(getNarrationUsage(db, NOW)).toMatchObject({ count: 1, players: { [ACTOR]: 1 } });
    expect(reply(openDoGate(db, ACTOR, clients(), NOW + DO_COOLDOWN_MS))).toBe(GATE_REPLIES.limit);
    const capped = world();
    setNarrationDailyCap(capped, 4); // a share of 1 per player
    const first = openDoGate(capped, ACTOR, clients(), NOW);
    if (first.ok) first.release();
    expect(reply(openDoGate(capped, ACTOR, clients(), NOW + DO_COOLDOWN_MS))).toBe(GATE_REPLIES.limit);
    expect(getNarrationUsage(capped, NOW).count).toBe(1);
  });
});
