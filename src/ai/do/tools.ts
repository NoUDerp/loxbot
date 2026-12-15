/**
 * The `/do` interpreter's tools, built per request from the scene: every
 * argument that names something is an enum of the game's own names, and a
 * tool whose list would be empty is left out. `parseDoCall` turns the model's
 * call back into a game action — or `invalid` — trusting nothing in it.
 */
import type { ToolCall, ToolSpec } from '../llmClient.js';
import { LANGUAGES, languageFrom } from '../style.js';
import type { DoScene, SceneItem } from './scene.js';

/** The short "how or why" every action may carry; screened before the narrator sees it. */
export const MANNER_WORDS = 15;
const manner = {
  type: 'string',
  description: `Optional: how or why the character does it, in at most ${MANNER_WORDS} plain English words, third person, from the player's message. Describe; never quote anything offensive.`,
};
const quantity = { type: 'integer', minimum: 1, description: 'How many (1 if not said)' };
const choice = (names: string[], description: string) => ({ type: 'string', enum: names, description });

export type ActionName = 'move' | 'pick_up' | 'drop' | 'consume' | 'hunt' | 'gather' | 'mine';

export type DoAction =
  | { kind: 'move'; placeId: string; place: string; label: string; reachable: boolean; method: 'walk' | 'vehicle'; manner?: string }
  | { kind: 'pick_up'; item: SceneItem; quantity: number; manner?: string }
  | { kind: 'drop'; item: SceneItem; quantity: number; manner?: string }
  | { kind: 'consume'; item: SceneItem; verb: 'eat' | 'drink'; manner?: string }
  | { kind: 'hunt'; creatureId: string; creature: string; manner?: string }
  | { kind: 'harvest'; method: 'gather' | 'mine'; itemId: string; resource: string; manner?: string }
  | { kind: 'look' }
  | { kind: 'roleplay'; summary: string }
  | { kind: 'clarify'; action: ActionName; options: DoAction[] }
  | { kind: 'refuse'; explanation?: string }
  | { kind: 'invalid'; reason: string };

/** The names each action can take, from the scene. */
function namesFor(scene: DoScene, action: ActionName): string[] {
  switch (action) {
    case 'move': return scene.places.map((p) => p.name);
    case 'pick_up': return scene.ground.map((i) => i.name);
    case 'drop': return scene.carrying.map((i) => i.name);
    case 'consume': return scene.consumables.map((i) => i.name);
    case 'hunt': return scene.creatures.map((c) => c.name);
    case 'gather': return scene.resources.filter((r) => r.method === 'gather').map((r) => r.name);
    case 'mine': return scene.resources.filter((r) => r.method === 'mine').map((r) => r.name);
  }
}

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required });

/** The tools whose result can be narrated, which carry the player's language while that option is on. */
const NARRATED: readonly string[] = ['move', 'pick_up', 'drop', 'consume', 'hunt', 'gather', 'mine', 'roleplay', 'clarify'];
const language = {
  type: 'string',
  enum: LANGUAGES,
  description: "The language the player's message is written in; English if that language isn't listed, or if unsure",
};

/**
 * The interpreter's tools for this scene. With `language` (the server's
 * player-language option), every tool that can lead to narration also takes the
 * player's language, from a fixed list; without it the tools are exactly as
 * they were before the option existed.
 */
export function doTools(scene: DoScene, opts: { language?: boolean } = {}): ToolSpec[] {
  const tools = baseTools(scene);
  if (!opts.language) return tools;
  return tools.map((t) => {
    const p = t.parameters as { properties?: Record<string, unknown> };
    return NARRATED.includes(t.name) ? { ...t, parameters: { ...p, properties: { ...p.properties, language } } } : t;
  });
}

/** The language a call names, if the option offered it and it is on the list and not English; null otherwise. */
export const callLanguage = (call: ToolCall | undefined): string | null => languageFrom(call?.args?.language);

function baseTools(scene: DoScene): ToolSpec[] {
  const tools: ToolSpec[] = [];
  const add = (action: ActionName, description: string, build: (names: string[]) => Record<string, unknown>) => {
    const names = namesFor(scene, action);
    if (names.length) tools.push({ name: action, description, parameters: build(names) });
  };
  add('move', 'Travel to a place. Any known place may be named; the game decides whether it can be reached.', (n) =>
    obj({ destination: choice(n, 'The place'), method: { type: 'string', enum: ['walk', 'vehicle'], description: 'vehicle only if the player asks for a ride or vehicle; otherwise walk' }, manner }, ['destination']));
  add('pick_up', 'Pick up something lying here.', (n) => obj({ item: choice(n, 'The item'), quantity, manner }, ['item']));
  add('drop', 'Drop something the character carries, leaving it here.', (n) => obj({ item: choice(n, 'The item'), quantity, manner }, ['item']));
  add('consume', 'Eat or drink something the character carries.', (n) =>
    obj({ item: choice(n, 'The item'), verb: { type: 'string', enum: ['eat', 'drink'], description: 'eat or drink, as the player put it' }, manner }, ['item', 'verb']));
  add('hunt', 'Hunt a creature here. It can go badly.', (n) => obj({ creature: choice(n, 'The creature'), manner }, ['creature']));
  add('gather', 'Start gathering a resource here.', (n) => obj({ resource: choice(n, 'The resource'), manner }, ['resource']));
  add('mine', 'Start mining a resource here.', (n) => obj({ resource: choice(n, 'The resource'), manner }, ['resource']));
  tools.push(
    { name: 'look', description: 'Look around: who and what is here, and where paths lead.', parameters: { type: 'object', properties: {} } },
    {
      name: 'roleplay',
      description: 'Speech, a gesture or an emotion with no game effect.',
      parameters: obj({ summary: { type: 'string', description: `What the character says or does, in at most ${MANNER_WORDS} plain English words, third person, starting with a verb. Describe; never quote anything offensive.` } }, ['summary']),
    },
    {
      name: 'clarify',
      description: 'Ask the player to choose when the action is clear but which person, item, place or creature is not. List the candidates.',
      parameters: obj({
        action: { type: 'string', enum: tools.map((t) => t.name), description: 'The action they want' },
        options: { type: 'array', items: { type: 'string' }, minItems: 2, description: 'The candidate names, exactly as listed for that action' },
        verb: { type: 'string', enum: ['eat', 'drink'], description: 'For consume only' },
      }, ['action', 'options']),
    },
    {
      name: 'cannot_do',
      description: 'The request is something the game has no action for here, is off-limits, or is not a real action at all.',
      parameters: obj({ explanation: { type: 'string', description: 'One short sentence on why' } }, ['explanation']),
    },
  );
  return tools;
}

const norm = (v: unknown) => String(v ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
function pick<T extends { name: string }>(list: T[], value: unknown): T | undefined {
  const v = norm(value);
  if (!v) return undefined;
  return list.find((x) => norm(x.name) === v) ?? list.find((x) => `${norm(x.name)}s` === v || `the${norm(x.name)}` === v);
}
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const count = (v: unknown, max: number) => Math.max(1, Math.min(max, Number.isInteger(v) ? (v as number) : 1));

/** One action from its tool name and arguments, or invalid. */
function resolve(scene: DoScene, name: string, a: Record<string, unknown>): DoAction {
  const m = text(a.manner);
  const withManner = <T extends object>(x: T) => (m ? { ...x, manner: m } : x);
  switch (name) {
    case 'move': {
      const p = pick(scene.places, a.destination);
      if (!p) return { kind: 'invalid', reason: 'unknown place' };
      return withManner({ kind: 'move', placeId: p.id, place: p.display, label: p.name, reachable: p.reachable, method: a.method === 'vehicle' ? 'vehicle' : 'walk' });
    }
    case 'pick_up':
    case 'drop': {
      const item = pick(name === 'pick_up' ? scene.ground : scene.carrying, a.item);
      if (!item) return { kind: 'invalid', reason: 'unknown item' };
      return withManner({ kind: name, item, quantity: count(a.quantity, item.quantity) });
    }
    case 'consume': {
      const item = pick(scene.consumables, a.item);
      if (!item) return { kind: 'invalid', reason: 'unknown item' };
      return withManner({ kind: 'consume', item, verb: a.verb === 'drink' ? 'drink' : 'eat' });
    }
    case 'hunt': {
      const c = pick(scene.creatures, a.creature);
      if (!c) return { kind: 'invalid', reason: 'unknown creature' };
      return withManner({ kind: 'hunt', creatureId: c.id, creature: c.name });
    }
    case 'gather':
    case 'mine': {
      const r = pick(scene.resources.filter((x) => x.method === name), a.resource);
      if (!r) return { kind: 'invalid', reason: 'unknown resource' };
      return withManner({ kind: 'harvest', method: name, itemId: r.itemId, resource: r.name });
    }
    case 'look':
      return { kind: 'look' };
    case 'roleplay': {
      const summary = asPredicate(text(a.summary) ?? '', scene);
      return summary ? { kind: 'roleplay', summary } : { kind: 'invalid', reason: 'empty roleplay' };
    }
    case 'cannot_do':
      return { kind: 'refuse', explanation: text(a.explanation) };
    default:
      return { kind: 'invalid', reason: `unknown tool ${name}` };
  }
}

const ACTIONS: ActionName[] = ['move', 'pick_up', 'drop', 'consume', 'hunt', 'gather', 'mine'];
const ARG: Record<ActionName, string> = { move: 'destination', pick_up: 'item', drop: 'item', consume: 'item', hunt: 'creature', gather: 'resource', mine: 'resource' };

/** The model's first tool call as a checked game action. */
/**
 * The summary follows the character's name ("Kestrel " + summary), so it
 * should start with a verb. Models sometimes start it with the name anyway, or
 * capitalise the verb: drop a leading name and lower-case a leading verb (but
 * not a name of someone present, which stays as written).
 */
export function asPredicate(summary: string, scene: Pick<DoScene, 'actor' | 'present'>): string {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const firstName = scene.actor.split(/\s/)[0] ?? scene.actor;
  let s = summary.replace(new RegExp(`^(${esc(scene.actor)}|${esc(firstName)})\\b[\\s,:-]*`, 'i'), '').trim();
  const first = s.split(/\s/)[0] ?? '';
  const isName = [scene.actor, ...scene.present].some((n) => n.split(/\s/)[0]?.toLowerCase() === first.toLowerCase());
  if (!isName && /^[A-Z][a-z]/.test(first)) s = s[0].toLowerCase() + s.slice(1);
  return s;
}

export function parseDoCall(call: ToolCall | undefined, scene: DoScene): DoAction {
  if (!call) return { kind: 'invalid', reason: 'no tool call' };
  if (!call.args) return { kind: 'invalid', reason: 'unreadable arguments' };
  if (call.name !== 'clarify') return resolve(scene, call.name, call.args);
  const action = call.args.action as ActionName;
  if (!ACTIONS.includes(action) || !Array.isArray(call.args.options)) return { kind: 'invalid', reason: 'unusable clarify' };
  const seen = new Set<string>();
  const options = (call.args.options as unknown[])
    .map((o) => resolve(scene, action, { [ARG[action]]: o, verb: call.args!.verb }))
    .filter((o) => o.kind !== 'invalid' && !seen.has(JSON.stringify(o)) && seen.add(JSON.stringify(o)));
  if (options.length === 0) return { kind: 'invalid', reason: 'clarify named nothing real' };
  // Even one real option is asked about: the model wasn't sure, so the player decides.
  return { kind: 'clarify', action, options: options.slice(0, 10) };
}
