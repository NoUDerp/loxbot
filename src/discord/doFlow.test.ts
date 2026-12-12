import { describe, expect, it } from 'vitest';
import { DO_COOLDOWN_MS, GATE_REPLIES } from '../ai/do/gate.js';
import { TEMPLATES } from '../ai/do/prompts.js';
import { ACTOR, NOW, buildWorld } from '../ai/doEval/world.js';
import type { AiClients, Completer, ToolReply } from '../ai/llmClient.js';
import { setNarrationEnabled } from '../ai/narration.js';
import { listAudit } from '../db/repositories/aiAudit.js';
import type { MovementDeps } from '../types.js';
import { performDo, type DoFlowDeps } from './doFlow.js';

function clients(call: ToolReply['calls'][number] | null, narration: string | null): AiClients {
  const c = (async () => 'SAFE') as Completer; // classifiers read this
  c.ready = () => true;
  const narrator = (async () => narration) as Completer;
  narrator.ready = () => true;
  narrator.withTools = async () => ({ text: null, calls: call ? [call] : [], moderated: false });
  narrator.detailed = async () => ({ text: narration, moderated: false });
  return { narrator, safety: [{ name: 's', complete: c }] };
}

function setup(over: Partial<DoFlowDeps> = {}) {
  const db = buildWorld();
  setNarrationEnabled(db, true);
  let now = NOW;
  const posts: string[] = [];
  const movement: MovementDeps = {
    db, now: () => now,
    grantView: async () => {}, revokeView: async () => {}, announce: async () => {},
    schedule: () => {}, cancel: () => {},
  };
  const deps: DoFlowDeps = {
    db, userId: ACTOR, text: 'drop two ore',
    ai: clients({ name: 'drop', args: { item: 'Ferrite Ore', quantity: 2 }, raw: '' }, 'Kestrel lets 2× Ferrite Ore fall to the floor.'),
    movement,
    ask: { choice: async () => 0, yesNo: async () => true },
    post: async (channelId, text) => { posts.push(`${channelId}: ${text}`); },
    ...over,
  };
  return { db, deps, posts, tick: (ms: number) => { now += ms; } };
}

describe('performDo', () => {
  it('runs the action, posts the narration in the location channel, and replies privately', async () => {
    const { db, deps, posts } = setup();
    expect(await performDo(deps)).toBe('Dropped 2× Ferrite Ore.');
    expect(posts).toEqual(['main-complex: Kestrel lets 2× Ferrite Ore fall to the floor.']);
    expect(listAudit(db)[0]).toMatchObject({ kind: 'do', outcome: 'posted' });
  });

  it('stops at the gate without calling a model', async () => {
    const { db, deps, posts } = setup();
    setNarrationEnabled(db, false);
    expect(await performDo(deps)).toBe(GATE_REPLIES.off);
    expect(posts).toEqual([]);
    expect(listAudit(db)).toEqual([]);
  });

  it('releases the in-flight lock after a run, even one that throws', async () => {
    const { deps, tick } = setup({ post: async () => { throw new Error('discord down'); } });
    await expect(performDo(deps)).rejects.toThrow('discord down');
    expect(await performDo(deps)).toBe(TEMPLATES.cooldown(15));
    tick(DO_COOLDOWN_MS);
    await expect(performDo(deps)).rejects.toThrow('discord down'); // not "busy"
  });
});
