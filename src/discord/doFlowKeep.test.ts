import { describe, expect, it, vi } from 'vitest';
import { ACTOR, NOW, buildWorld, evalHooks } from '../ai/doEval/world.js';
import type { AiClients, Completer } from '../ai/llmClient.js';
import { setNarrationEnabled } from '../ai/narration.js';
import type { DoResult } from '../ai/do/run.js';
import type { MovementDeps } from '../types.js';
import { performDo, type DoFlowDeps } from './doFlow.js';

// Whatever the pipeline hands back, only a narrated line goes with the names it kept (sixth review, 2026-12-31).
const result = vi.hoisted(() => ({ next: null as DoResult | null }));
vi.mock('../ai/do/run.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ai/do/run.js')>()),
  runDo: async () => result.next!,
}));

function deps(): { d: DoFlowDeps; keeps: unknown[] } {
  const db = buildWorld();
  setNarrationEnabled(db, true);
  const c = (async () => 'SAFE') as Completer;
  c.ready = () => true;
  const narrator = (async () => '') as Completer; // the pipeline itself is replaced; the gate wants a narrator with tools
  narrator.ready = () => true;
  narrator.withTools = async () => ({ text: null, calls: [], moderated: false });
  const ai: AiClients = { narrator, safety: [{ name: 's', complete: c }] };
  const movement: MovementDeps = { db, now: () => NOW, grantView: async () => {}, revokeView: async () => {}, announce: async () => {}, schedule: () => {}, cancel: () => {} };
  const keeps: unknown[] = [];
  return {
    keeps,
    d: {
      db, userId: ACTOR, text: 'wave', ai, movement,
      ask: { choice: async () => 0, yesNo: async () => true },
      hooks: evalHooks([]),
      post: async (_c, _t, _q, _p, _s, keep) => { keeps.push(keep); return true; },
    },
  };
}

describe('performDo: what goes to the channel with a line', () => {
  it('a plain line goes without names to escape, even if its result carries them; a narrated one with them', async () => {
    const plain = deps();
    result.next = { stage: 'fallback', privateReply: '', publicPost: '*Kes\\_trel waves.*', keep: ['Kes_trel'] };
    await performDo(plain.d);
    expect(plain.keeps).toEqual([undefined]);
    const told = deps();
    result.next = { stage: 'narrated', privateReply: '', publicPost: 'Kes_trel waves.', keep: ['Kes_trel'] };
    await performDo(told.d);
    expect(told.keeps).toEqual([['Kes_trel']]);
  });
});
