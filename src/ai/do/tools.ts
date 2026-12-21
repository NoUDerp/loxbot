/**
 * The `/do` interpreter's tools, built per request from the scene: every
 * argument that names something is an enum of the game's own names, and a
 * tool whose list would be empty is left out. `parseDoCall` turns the model's
 * call back into a game action — or `invalid` — trusting nothing in it.
 */
import type { ToolCall, ToolSpec } from '../llmClient.js';
import { sameItem, type DoScene, type SceneCargoShip, type SceneItem, type ScenePerson, type SceneRemains, type SceneShip } from './scene.js';

/** The short "how or why" every action may carry; screened before the narrator sees it. */
export const MANNER_WORDS = 30;
const manner = {
  type: 'string',
  description: `Optional: how or why the character does it, in at most ${MANNER_WORDS} plain English words, third person (call everyone by name or "they", never he or she), from the player's message. Describe; never quote anything offensive.`,
};
const quantity = { type: 'integer', minimum: 1, description: 'How many (1 if not said)' };
const choice = (names: string[], description: string) => ({ type: 'string', enum: names, description });

export type ActionName = 'move' | 'pick_up' | 'drop' | 'consume' | 'hunt' | 'gather' | 'mine'
  | 'buy' | 'sell' | 'give' | 'give_credits' | 'gamble' | 'steal' | 'trade' | 'accuse' | 'apprehend' | 'look_at'
  | 'loot' | 'craft' | 'pillage' | 'charter' | 'load_ship' | 'unload_ship';
export type Game = 'coinflip' | 'dice';
/** What `check` looks up (2026-12-18): the private commands /inventory, /balance, /map, /weather and /wanted. */
export const CHECKS = ['inventory', 'credits', 'map', 'weather', 'wanted'] as const;
/** `cargo` (2026-12-21, /cargo view) is offered only to someone with a ship. */
export type CheckWhat = typeof CHECKS[number] | 'cargo';
const checksFor = (scene: DoScene): readonly CheckWhat[] => (scene.ownsShip ? [...CHECKS, 'cargo'] : CHECKS);

export type DoAction =
  | { kind: 'move'; placeId: string; place: string; label: string; reachable: boolean; method: 'walk' | 'vehicle'; manner?: string }
  | { kind: 'pick_up'; item: SceneItem; quantity: number; manner?: string }
  | { kind: 'drop'; item: SceneItem; quantity: number; manner?: string }
  | { kind: 'consume'; item: SceneItem; verb: 'eat' | 'drink'; manner?: string }
  | { kind: 'hunt'; creatureId: string; creature: string; manner?: string }
  | { kind: 'harvest'; method: 'gather' | 'mine'; itemId: string; resource: string; manner?: string }
  | { kind: 'buy' | 'sell'; itemId: string; item: string; quantity: number; unitPrice: number; manner?: string }
  | { kind: 'give'; person: ScenePerson; item: SceneItem; quantity: number; manner?: string }
  /**
   * The character's own credits to someone here (2026-12-20). amount null: none named (asked for in words,
   * never guessed). Never narrated, so no "how or why": the recipient is pinged without the amount.
   */
  | { kind: 'give_credits'; person: ScenePerson; amount: number | null }
  /** bet null: the player named no amount (asked for in words, never guessed). */
  | { kind: 'gamble'; game: Game; bet: number | null; manner?: string }
  | { kind: 'steal' | 'accuse' | 'apprehend'; person: ScenePerson; manner?: string }
  | { kind: 'trade'; person: ScenePerson; offer: SceneItem; offerQuantity: number; wantItemId: string; want: string; wantQuantity: number; manner?: string }
  | { kind: 'look' }
  /** From the remains of a dead character here (2026-12-18, as /loot); item null: the player picks, privately. */
  | { kind: 'loot'; remains: SceneRemains; item: SceneItem | null; quantity: number; manner?: string }
  /** One recipe made here (2026-12-18, as /craft). */
  | { kind: 'craft'; recipeId: string; recipe: string; manner?: string }
  /** A ruin here raided (2026-12-18, as /pillage). */
  | { kind: 'pillage'; ruinId: string; ruin: string; manner?: string }
  /**
   * A private room (2026-12-18, as /room). A new room's name is the player's own
   * words (run.ts checks the model's against what they typed); enter with room
   * null: they pick, privately; key: someone here; revoke: a key holder.
   */
  | { kind: 'room'; action: 'create'; name: string }
  | { kind: 'room'; action: 'enter'; room: { threadId: string; name: string } | null }
  | { kind: 'room'; action: 'key' | 'revoke'; person: ScenePerson }
  | { kind: 'room'; action: 'disband' }
  /** Out of the private room they're in, back into the place's main area (2026-12-20). */
  | { kind: 'room'; action: 'leave' }
  /** The player's own fine paid (2026-12-18, as /payfine). */
  /** `fine`: the live fine the player was asked to pay (set by runDo); execute pays only that. */
  | { kind: 'pay_fine'; fine?: number }
  /** Their own ship flown to another starport (2026-12-18, as /charter); ship null: asked when they have several. */
  | { kind: 'charter'; destId: string; destination: string; ship: SceneShip | null }
  /**
   * Things moved between their pack and their own ship's hold (2026-12-21, as /cargo). `item` null: everything;
   * `quantity` null: all of it; `ship` null: asked, as more than one could be meant.
   */
  | { kind: 'cargo'; dir: 'load' | 'unload'; item: SceneItem | null; quantity: number | null | 'ask'; ship: SceneCargoShip | null; manner?: string }
  /** A private look-up (2026-12-18): the command's own text, never narrated. */
  | { kind: 'check'; what: CheckWhat }
  /** Another character here, looked over as `/look` does (2026-12-17). Private, so never narrated: no "how or why". */
  | { kind: 'look_at'; person: ScenePerson }
  /** A seat on this starport's shuttle (2026-12-17); `destId` null: wherever the next one flies. */
  | { kind: 'book_shuttle'; destId: string | null; destination: string | null; cancel: boolean }
  | { kind: 'roleplay'; summary: string }
  /** A change to the character sheet itself (2026-12-17): the player is pointed to `/profile`; nothing runs. */
  | { kind: 'edit_profile' }
  | { kind: 'clarify'; action: ActionName; options: DoAction[] }
  /** `hold`: they asked for their ship's hold where it can't be reached; the game says why (2026-12-21). */
  | { kind: 'refuse'; explanation?: string; hold?: true }
  | { kind: 'invalid'; reason: string };

/** The names each action can take, from the scene. */
function namesFor(scene: DoScene, action: ActionName): string[] {
  switch (action) {
    case 'move': return scene.places.map((p) => p.name);
    case 'pick_up': return scene.ground.map((i) => i.name);
    // Not in a private room (2026-12-20): it would land on the main area's ground.
    case 'drop': return scene.room ? [] : scene.carrying.map((i) => i.name);
    case 'consume': return scene.consumables.map((i) => i.name);
    case 'hunt': return scene.creatures.map((c) => c.name);
    case 'gather': return scene.resources.filter((r) => r.method === 'gather').map((r) => r.name);
    case 'mine': return scene.resources.filter((r) => r.method === 'mine').map((r) => r.name);
    case 'buy': return scene.forSale.map((e) => e.name);
    case 'sell': return scene.buying.map((e) => e.name);
    case 'steal': case 'accuse': case 'look_at': return (scene.people ?? []).map((p) => p.label);
    case 'apprehend': return (scene.people ?? []).filter((p) => p.wanted).map((p) => p.label);
    // Two lists: offered only when someone is here and something is carried.
    case 'give': case 'trade': return scene.carrying.length ? (scene.people ?? []).map((p) => p.label) : [];
    // Credits (2026-12-20): whenever someone is here and the character has any, whatever they carry.
    case 'give_credits': return scene.credits > 0 ? (scene.people ?? []).map((p) => p.label) : [];
    case 'gamble': return scene.gambling ? ['coinflip', 'dice'] : [];
    case 'loot': return scene.remains.map((r) => r.label);
    case 'craft': return scene.recipes.map((r) => r.name);
    case 'pillage': return scene.ruins.map((r) => r.name);
    case 'charter': return scene.charter?.destinations.map((d) => d.name) ?? [];
    case 'load_ship': return withEverything(scene.cargo?.loadable);
    case 'unload_ship': return withEverything(scene.cargo?.stowed);
  }
}

/** Said outright, never by leaving the item out: a forgotten name must not move the whole pack. */
const EVERYTHING = 'everything';
const withEverything = (items: SceneItem[] = []) => (items.length ? [EVERYTHING, ...items.map((i) => i.name)] : []);

/** The ships a load or unload could mean: any to load; to unload, those with the item (or anything) in them. */
export function cargoShipsFor(scene: DoScene, dir: 'load' | 'unload', item: SceneItem | null): SceneCargoShip[] {
  const ships = scene.cargo?.ships ?? [];
  return dir === 'load' ? ships : ships.filter((s) => s.hold.some((i) => !item || sameItem(i.ref, item.ref)));
}

/** They have a ship, but its hold can't be reached from where they are. */
const holdOutOfReach = (scene: DoScene): boolean => !!scene.ownsShip && !scene.cargo;

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object', properties, required });

/** What can be done with rooms here: create without one; key, revoke and disband with one; enter where they may. */
export function roomActions(scene: DoScene): ('create' | 'enter' | 'key' | 'revoke' | 'disband' | 'leave')[] {
  const { owned, enterable } = scene.rooms;
  return [
    ...(owned ? [] : ['create' as const]),
    ...(enterable.length ? ['enter' as const] : []),
    ...(owned && scene.people?.length ? ['key' as const] : []),
    ...(owned?.keyHolders.length ? ['revoke' as const] : []),
    ...(owned ? ['disband' as const] : []),
    // Also out in the main area with a room to go into (live report, 2026-12-20): "leave the room" typed in the
    // place's channel (which already took them out) was read as enter, the only room action that moves them.
    ...(scene.room || enterable.length ? ['leave' as const] : []),
  ];
}

/**
 * The interpreter's tools for this scene. They never ask for a language: the
 * narration language is chosen (the server's, or the player's own), not
 * guessed from the message, so these are the tools from before the style work.
 */
export function doTools(scene: DoScene): ToolSpec[] {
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
  // The other commands' actions (2026-12-18).
  add('loot', 'Take something from the remains of a dead character here (not things lying loose on the ground).', (n) =>
    obj({
      remains: choice(n, 'Whose remains'),
      item: choice([...new Set(scene.remains.flatMap((r) => r.items.map((i) => i.name)))], 'The item, if they named one'),
      quantity,
      manner,
    }, ['remains']));
  add('craft', 'Make something now from a recipe here, using items the character carries.', (n) => obj({ recipe: choice(n, 'The recipe'), manner }, ['recipe']));
  add('pillage', 'Raid a ruin here for what it holds. It can go badly.', (n) => obj({ ruin: choice(n, 'The ruin'), manner }, ['ruin']));
  // Their own ship only: a flight on the public shuttle is book_shuttle. Never narrated: the flight posts its own lines.
  add('charter', "Fly the character's own ship from this starport to another starport (uses fuel).", (n) =>
    obj({
      destination: choice(n, 'The starport'),
      ...(scene.charter && scene.charter.ships.length > 1 ? { ship: choice(scene.charter.ships.map((sh) => sh.label), 'Which of their ships, if they named one') } : {}),
    }, ['destination']));
  // Their own ship's hold (2026-12-21), at any starport. Free, and undone by the other, so nothing is asked first.
  const cargoArgs = (n: string[], whose: string) => obj({
    item: choice(n, `The item, or "${EVERYTHING}" for all ${whose}`),
    quantity: { type: 'integer', minimum: 1, description: 'How many, only if they said; leave it out for all of it' },
    ...(scene.cargo && scene.cargo.ships.length > 1 ? { ship: choice(scene.cargo.ships.map((s) => s.label), 'Which of their ships, if they named one') } : {}),
    manner,
  }, ['item']);
  add('load_ship', "Put things the character carries into the hold of their own ship, docked here (load, stow or store them aboard).", (n) => cargoArgs(n, 'they carry'));
  add('unload_ship', "Take things out of the hold of the character's own ship, docked here, to carry them (unload or fetch them).", (n) => cargoArgs(n, "that's in the hold"));
  // Risky actions: each is confirmed with the player, in code-written words, before the game runs it.
  const carried = scene.carrying.map((i) => i.name);
  add('buy', 'Buy something from the shop here.', (n) => obj({ item: choice(n, 'The item'), quantity, manner }, ['item']));
  add('sell', 'Sell something the character carries to the shop here.', (n) => obj({ item: choice(n, 'The item'), quantity, manner }, ['item']));
  add('give', 'Give something the character carries to another character here.', (n) =>
    obj({ person: choice(n, 'Who to give it to'), item: choice(carried, 'The item'), quantity, manner }, ['person', 'item']));
  add('give_credits', "Hand some of the character's own credits (money) to another character here, now. Saying they owe, will pay or want money is roleplay.", (n) =>
    obj({ person: choice(n, 'Who to give them to'), amount: { type: 'integer', minimum: 1, description: 'The credits the player said to give; leave it out if they named no amount' } }, ['person']));
  add('gamble', 'Gamble credits here on a coin flip or a dice roll.', (n) =>
    obj({ game: choice(n, 'coinflip or dice'), bet: { type: 'integer', minimum: 1, description: 'The credits the player said to bet; leave it out if they named no amount' }, manner }, ['game']));
  // Steal, accuse and apprehend are never narrated, so they carry no "how or why".
  add('steal', 'Try to steal from another character here. The game decides whether it works.', (n) => obj({ person: choice(n, 'Who to steal from') }, ['person']));
  add('trade', 'Offer another character here something the character carries in exchange for something of theirs.', (n) =>
    obj({
      person: choice(n, 'Who to trade with'),
      offer: choice(carried, 'What the character offers'),
      offer_quantity: quantity,
      want: choice(scene.allItems.map((i) => i.name), 'What the character wants in return'),
      want_quantity: quantity,
      manner,
    }, ['person', 'offer', 'want']));
  add('accuse', 'Accuse another character here of a crime, before the law.', (n) => obj({ person: choice(n, 'Who to accuse') }, ['person']));
  add('apprehend', 'Take down a wanted character here.', (n) => obj({ person: choice(n, 'Who to apprehend') }, ['person']));
  // As /look (2026-12-17, live: "look loxen over" and "inspect loxen" became nothing, the place list or a public roleplay line).
  add('look_at', 'Look another character here over: their profile, and more the better the character knows them. Only the player learns what they see; others see the look.', (n) =>
    obj({ person: choice(n, 'Who to look at') }, ['person']));
  // At a starport only (2026-12-17, live: "book a seat on the shuttle to landing-port-36" became a move that failed).
  if (scene.shuttle?.destinations.length) {
    tools.push({
      name: 'book_shuttle',
      description: 'Book, board or catch the shuttle from this starport to another starport (one flies at a time, in turn), or give up a seat. This is how to fly from here.',
      parameters: obj({
        destination: choice(scene.shuttle.destinations.map((d) => d.name), 'The starport they want to fly to, if they named one'),
        cancel: { type: 'boolean', description: 'true only if they want to give up or cancel their seat' },
      }, []),
    });
  }
  // Rooms (2026-12-18): only what can be done here, with the names to do it with. Other players' room
  // names are never given (review: they are unscreened text): which room to enter is picked by code.
  const rooms = roomActions(scene);
  if (rooms.length) {
    const { owned } = scene.rooms;
    const keyed = owned?.keyHolders ?? [];
    const persons = [...new Set([...(rooms.includes('key') ? (scene.people ?? []).map((p) => p.label) : []), ...keyed.map((p) => p.label)])];
    tools.push({
      name: 'room',
      description: `The character's private room here (a private thread): create one, enter one they have a key to (room names aren't shown to you: call enter even when they don't say which, and the game finds it from their words or asks them; never clarify which room), give someone here a key, take a key back, or disband their own${scene.room ? `, or leave the room they're in, back out into the rest of ${scene.place} (going back out, to the main area or the hall: this, never move)` : rooms.includes('leave') ? `, or leave a room (they're in no room now, already out in the main area of ${scene.place}: a request to leave, exit or step out of a room is this, never enter)` : ''}.`,
      parameters: obj({
        action: { type: 'string', enum: rooms, description: 'What to do' },
        ...(rooms.includes('create') ? { name: { type: 'string', description: "For create: the name the player gave the new room, exactly as they wrote it; leave it out if they gave it no name" } } : {}),
        ...(persons.length ? { person: choice(persons, 'For key: who here gets one; for revoke: whose key is taken back') } : {}),
      }, ['action']),
    });
  }
  // Only while the player is wanted (2026-12-18); whether a fine can settle it is the game's to say.
  // With no action to name, "load my ore onto the ship" became a walk to the starport (paid check, 2026-12-21: 4 of 5).
  if (holdOutOfReach(scene)) {
    tools.push({ name: 'load_or_unload_ship', description: "Load or unload the character's own ship: put things aboard it, or take them out of its hold. It can't be reached from here, and the game tells the player why. When they ask for this, call it: never call move to take them to the ship or a starport instead.", parameters: obj({}, []) });
  }
  if (scene.wanted) {
    tools.push({ name: 'pay_fine', description: "Pay the fine for the character's own crime, so they are no longer wanted.", parameters: { type: 'object', properties: {} } });
  }
  tools.push(
    { name: 'look', description: 'Look around: who and what is here, and where paths lead.', parameters: { type: 'object', properties: {} } },
    {
      name: 'check',
      // A ship's hold only for someone with a ship (2026-12-21): the words are as before for everyone else.
      description: `Look up what the character carries, ${scene.ownsShip ? "what is in their ship's hold, " : ''}their credits, their map of the places they know, the weather here, or who is wanted. Only the player sees the answer; others see the character check.`,
      parameters: obj({ what: { type: 'string', enum: [...checksFor(scene)], description: `inventory (what they carry), credits (their money), map, weather, ${scene.ownsShip ? "wanted (who is wanted), or cargo (what is in their ship's hold)" : 'or wanted (who is wanted)'}` } }, ['what']),
    },
    {
      name: 'edit_profile',
      description: "Change the player's character sheet itself, outside the story: name, pronouns, bio or description, portrait, species, origin or demeanor. The game opens the sheet's editor for them.",
      parameters: { type: 'object', properties: {} },
    },
    {
      name: 'roleplay',
      description: 'Speech, a gesture or an emotion with no game effect.',
      parameters: obj({ summary: { type: 'string', description: `What the character says or does, in at most ${MANNER_WORDS} plain English words, third person (call everyone by name or "they", never he or she), starting with a verb. Describe; never quote anything offensive.` } }, ['summary']),
    },
    {
      name: 'clarify',
      description: 'Ask the player to choose when the action is clear but which person, item, place or creature is not. List the candidates.',
      parameters: obj({
        action: { type: 'string', enum: tools.map((t) => t.name).filter((t) => (ACTIONS as string[]).includes(t)), description: 'The action they want' },
        options: { type: 'array', items: { type: 'string' }, minItems: 2, description: 'The candidate names, exactly as listed for that action' },
        verb: { type: 'string', enum: ['eat', 'drink'], description: 'For consume only' },
        ...(scene.cargo ? { quantity: { type: 'integer', minimum: 1, description: 'For load_ship and unload_ship only: how many, if they said a number' } } : {}),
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
/**
 * A person: a label as written (case aside), else one character only whose
 * label or name reads the same once spaces and punctuation go — "Mira (1)" and
 * a character named "Mira 1" both read "mira1", so that matches neither.
 */
function person(list: ScenePerson[], value: unknown): ScenePerson | undefined {
  const raw = String(value ?? '').trim().toLowerCase();
  const exact = list.filter((p) => p.label.toLowerCase() === raw);
  if (exact.length === 1) return exact[0];
  const v = norm(value);
  if (!v) return undefined;
  const loose = list.filter((p) => norm(p.label) === v || norm(p.name) === v);
  return loose.length === 1 && (norm(loose[0].label) === v || loose[0].label === loose[0].name) ? loose[0] : undefined;
}
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const count = (v: unknown, max: number) => Math.max(1, Math.min(max, Number.isInteger(v) ? (v as number) : 1));
/** A whole positive number, written as one or as digits; else null. */
const amount = (v: unknown): number | null => {
  const n = typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) && (n as number) > 0 ? (n as number) : null;
};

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
      if (name === 'drop' && scene.room) return { kind: 'invalid', reason: 'nothing is dropped in a room' };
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
    case 'buy':
    case 'sell': {
      const e = pick(name === 'buy' ? scene.forSale : scene.buying, a.item);
      if (!e) return { kind: 'invalid', reason: 'unknown item' };
      const held = scene.carrying.find((i) => i.ref.kind === 'stack' && i.ref.itemId === e.itemId)?.quantity ?? 1;
      return withManner({ kind: name, itemId: e.itemId, item: e.display, quantity: count(a.quantity, name === 'buy' ? Math.max(1, Math.floor(e.stock)) : held), unitPrice: e.price });
    }
    case 'give': {
      const p = person(scene.people ?? [], a.person);
      if (!p) return { kind: 'invalid', reason: 'unknown person' };
      const item = pick(scene.carrying, a.item);
      if (!item) return { kind: 'invalid', reason: 'unknown item' };
      return withManner({ kind: 'give', person: p, item, quantity: count(a.quantity, item.quantity) });
    }
    case 'give_credits': {
      const p = person(scene.people ?? [], a.person);
      if (!p) return { kind: 'invalid', reason: 'unknown person' };
      return { kind: 'give_credits', person: p, amount: amount(a.amount) };
    }
    case 'gamble': {
      if (!scene.gambling || (a.game !== 'coinflip' && a.game !== 'dice')) return { kind: 'invalid', reason: 'unknown game' };
      return withManner({ kind: 'gamble', game: a.game, bet: amount(a.bet) });
    }
    case 'steal':
    case 'accuse':
    case 'apprehend': {
      const p = person((scene.people ?? []).filter((x) => name !== 'apprehend' || x.wanted), a.person);
      if (!p) return { kind: 'invalid', reason: 'unknown person' };
      return { kind: name, person: p };
    }
    case 'trade': {
      const p = person(scene.people ?? [], a.person);
      if (!p) return { kind: 'invalid', reason: 'unknown person' };
      const offer = pick(scene.carrying, a.offer);
      const want = pick(scene.allItems, a.want);
      if (!offer || !want) return { kind: 'invalid', reason: 'unknown item' };
      return withManner({
        kind: 'trade', person: p, offer, offerQuantity: count(a.offer_quantity, offer.quantity),
        wantItemId: want.itemId, want: want.display, wantQuantity: count(a.want_quantity, 999),
      });
    }
    case 'look':
      return { kind: 'look' };
    case 'loot': {
      const r = pick(scene.remains.map((x) => ({ ...x, name: x.label })), a.remains);
      if (!r) return { kind: 'invalid', reason: 'unknown remains' };
      const remains = scene.remains.find((x) => x.corpseId === r.corpseId)!;
      if (a.item === undefined || a.item === null || a.item === '') return withManner({ kind: 'loot', remains, item: null, quantity: 1 });
      const item = pick(remains.items, a.item);
      if (!item) return { kind: 'invalid', reason: 'unknown item' };
      return withManner({ kind: 'loot', remains, item, quantity: count(a.quantity, item.quantity) });
    }
    case 'craft': {
      const r = pick(scene.recipes, a.recipe);
      return r ? withManner({ kind: 'craft', recipeId: r.recipeId, recipe: r.display }) : { kind: 'invalid', reason: 'unknown recipe' };
    }
    case 'pillage': {
      const r = pick(scene.ruins, a.ruin);
      return r ? withManner({ kind: 'pillage', ruinId: r.id, ruin: r.name }) : { kind: 'invalid', reason: 'unknown ruin' };
    }
    case 'charter': {
      const c = scene.charter;
      const d = c ? pick(c.destinations, a.destination) : undefined;
      if (!c || !d) return { kind: 'invalid', reason: 'unknown starport' };
      if (c.ships.length === 1) return { kind: 'charter', destId: d.id, destination: d.name, ship: c.ships[0] };
      if (a.ship === undefined || a.ship === null || a.ship === '') return { kind: 'charter', destId: d.id, destination: d.name, ship: null };
      const ship = pick(c.ships.map((sh) => ({ ...sh, name: sh.label })), a.ship);
      return ship ? { kind: 'charter', destId: d.id, destination: d.name, ship: c.ships.find((sh) => sh.instanceId === ship.instanceId)! } : { kind: 'invalid', reason: 'unknown ship' };
    }
    case 'load_ship':
    case 'unload_ship': {
      const c = scene.cargo;
      if (!c) return { kind: 'invalid', reason: 'no ship here' };
      const dir = name === 'load_ship' ? 'load' as const : 'unload' as const;
      const item = norm(a.item) === EVERYTHING ? null : pick(dir === 'load' ? c.loadable : c.stowed, a.item);
      if (item === undefined) return { kind: 'invalid', reason: 'unknown item' };
      // No number is all of it; one that makes no sense isn't: they're asked.
      const all = a.quantity === undefined || a.quantity === null || ['', 'all', EVERYTHING].includes(norm(a.quantity));
      const quantity = all ? null : amount(a.quantity) ?? 'ask' as const;
      const able = cargoShipsFor(scene, dir, item);
      const cargo = (ship: SceneCargoShip | null): DoAction => withManner({ kind: 'cargo', dir, item, quantity: item ? quantity : null, ship });
      if (c.ships.length > 1 && text(a.ship)) {
        const label = pick(c.ships.map((s) => ({ name: s.label })), a.ship)?.name;
        return label ? cargo(c.ships.find((s) => s.label === label)!) : { kind: 'invalid', reason: 'unknown ship' };
      }
      return cargo(able.length === 1 ? able[0] : null);
    }
    case 'load_or_unload_ship':
      return holdOutOfReach(scene) ? { kind: 'refuse', hold: true } : { kind: 'invalid', reason: 'no such action here' };
    case 'room': {
      const action = a.action;
      if (typeof action !== 'string' || !(roomActions(scene) as string[]).includes(action)) return { kind: 'invalid', reason: 'unknown room action' };
      switch (action) {
        case 'create': {
          const name = text(a.name);
          return name ? { kind: 'room', action: 'create', name } : { kind: 'invalid', reason: 'no room name' };
        }
        case 'enter': {
          // Which room is code's to say (the player's words, or a private list): the model never sees the names.
          const only = scene.rooms.enterable.length === 1 ? scene.rooms.enterable[0] : null;
          return { kind: 'room', action: 'enter', room: only ? { threadId: only.threadId, name: only.name } : null };
        }
        case 'key': case 'revoke': {
          const p = person(action === 'key' ? scene.people ?? [] : scene.rooms.owned?.keyHolders ?? [], a.person);
          return p ? { kind: 'room', action, person: p } : { kind: 'invalid', reason: 'unknown person' };
        }
        case 'leave':
          return { kind: 'room', action: 'leave' };
        default:
          return { kind: 'room', action: 'disband' };
      }
    }
    case 'pay_fine':
      return scene.wanted ? { kind: 'pay_fine' } : { kind: 'invalid', reason: 'not wanted' };
    case 'check':
      return (checksFor(scene) as readonly unknown[]).includes(a.what) ? { kind: 'check', what: a.what as CheckWhat } : { kind: 'invalid', reason: 'unknown check' };
    case 'edit_profile':
      return { kind: 'edit_profile' };
    case 'look_at': {
      const p = person(scene.people ?? [], a.person);
      return p ? { kind: 'look_at', person: p } : { kind: 'invalid', reason: 'unknown person' };
    }
    case 'book_shuttle': {
      if (!scene.shuttle) return { kind: 'invalid', reason: 'not at a starport' };
      const cancel = a.cancel === true || a.cancel === 'true';
      if (a.destination === undefined || a.destination === null || a.destination === '' || cancel) return { kind: 'book_shuttle', destId: null, destination: null, cancel };
      const d = pick(scene.shuttle.destinations, a.destination);
      if (!d) return { kind: 'invalid', reason: 'unknown starport' };
      return { kind: 'book_shuttle', destId: d.id, destination: d.name, cancel };
    }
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

/** The actions clarify can ask about: one target each. Give, trade and gamble carry more than one, so the model must name them all. */
const ACTIONS: ActionName[] = ['move', 'pick_up', 'drop', 'consume', 'hunt', 'gather', 'mine', 'buy', 'sell', 'steal', 'accuse', 'apprehend', 'look_at', 'loot', 'craft', 'pillage', 'charter', 'load_ship', 'unload_ship'];
const ARG: Partial<Record<ActionName, string>> = {
  move: 'destination', pick_up: 'item', drop: 'item', consume: 'item', hunt: 'creature', gather: 'resource', mine: 'resource',
  buy: 'item', sell: 'item', steal: 'person', accuse: 'person', apprehend: 'person', look_at: 'person',
  loot: 'remains', craft: 'recipe', pillage: 'ruin', charter: 'destination', load_ship: 'item', unload_ship: 'item',
};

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
    .map((o) => resolve(scene, action, { [ARG[action]!]: o, verb: call.args!.verb, ...(action === 'load_ship' || action === 'unload_ship' ? { quantity: call.args!.quantity } : {}) }))
    .filter((o) => o.kind !== 'invalid' && !seen.has(JSON.stringify(o)) && seen.add(JSON.stringify(o)));
  if (options.length === 0) return { kind: 'invalid', reason: 'clarify named nothing real' };
  // Even one real option is asked about: the model wasn't sure, so the player decides.
  return { kind: 'clarify', action, options: options.slice(0, 10) };
}
