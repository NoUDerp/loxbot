import { describe, expect, it } from 'vitest';
import { setPlayerLocation } from '../../db/repositories/players.js';
import { ACTOR, NOW, buildWorld } from '../doEval/world.js';
import type { AiClients, Completer } from '../llmClient.js';
import { getNarrationUsage, setAiBlocked, setNarrationDailyCap, setNarrationEnabled, setNarrationPlayerHourly } from '../narration.js';
import { recordFlag, FLAGS_TO_PAUSE } from '../safety/strikes.js';
import { DO_COOLDOWN_MS, GATE_REPLIES, openDoGate, withDoGate } from './gate.js';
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
