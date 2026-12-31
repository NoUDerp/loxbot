import { NARRATION_COLOR } from './aiIdentity.js';
import { getWorldAiName } from '../db/repositories/config.js';
import { describe, expect, it, vi } from 'vitest';
import { DO_COOLDOWN_MS, GATE_REPLIES } from '../ai/do/gate.js';
import { TEMPLATES } from '../ai/do/prompts.js';
import { ACTOR, NOW, buildWorld, evalHooks } from '../ai/doEval/world.js';
import type { AiClients, Completer, ToolReply } from '../ai/llmClient.js';
import { setAiBlocked, setNarrationEnabled, setNarrationPlayerHourly } from '../ai/narration.js';
import { listAudit } from '../db/repositories/aiAudit.js';
import type { MovementDeps } from '../types.js';
import { addDiscovery } from '../db/repositories/playerDiscoveries.js';
import { addBalance, getBalance, setPlayerLocation } from '../db/repositories/players.js';
import { addFamiliarity, getFamiliarity, TALK_GAIN } from '../world/familiarity.js';
import { getBooking } from '../db/repositories/shuttleBookings.js';
import { createRoute } from '../db/repositories/transitRoutes.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { upsertEdge } from '../db/repositories/routes.js';
import { inventoryText, mapParts } from '../world/playerInfo.js';
import { channelPoster, NOT_POSTED, performDo, performDoGuide, performDoOutcome, SUPERSEDE_WAIT_MS, type DoFlowDeps } from './doFlow.js';
import { newestSceneRows } from '../db/repositories/sceneLines.js';
import { describeScene } from '../ai/do/execute.js';
import { doGuide } from '../ai/do/guide.js';
import { buildDoScene } from '../ai/do/scene.js';
import { addRoomKey, createRoom, removeRoomKey } from '../db/repositories/rooms.js';
import { lockOwnerRooms } from '../world/rooms.js';
import { giveItem } from '../world/inventory.js';
import { recordSceneLine } from '../db/repositories/sceneLines.js';
import { enterRoomPresence, leaveRoomPresence } from '../world/roomPresence.js';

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
  const keeps: (readonly string[] | undefined)[] = [];
  const law: string[] = [];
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
    hooks: evalHooks(law),
    post: async (channelId, text, quiet, _ping, _summary, keep) => { posts.push(`${channelId}: ${quiet ? '(quiet) ' : ''}${text}`); keeps.push(keep); return true; },
    ...over,
  };
  return { db, deps, posts, keeps, law, tick: (ms: number) => { now += ms; } };
}

describe('performDo', () => {
  it("a ride the player can't pay for: the fare is in no prompt for the story, and a story with it isn't posted (2026-12-21)", async () => {
    const prompts: string[] = [];
    const ai = clients({ name: 'move', args: { destination: 'Refinery', method: 'vehicle' }, raw: '' }, null);
    ai.narrator!.detailed = async (system, user) => {
      prompts.push(system, user);
      return { text: 'Kestrel turns back from the Refinery ride, short of the 777 fare.', moderated: false };
    };
    const { db, deps, posts } = setup({ text: 'take a ride to the refinery', ai });
    upsertEdge(db, 'main-complex', 'refinery', { methods: 'walk,vehicle', vehicleSeconds: 10, vehicleFare: 777 });
    const reply = await performDo(deps);
    expect(reply).toBe('Cannot move: You cannot afford the fare (777).');
    expect(prompts.length).toBeGreaterThan(0);
    expect(prompts.join('\n')).not.toMatch(/777|cannot afford/);
    expect(posts).toEqual(["main-complex: *Kestrel can't set off for Refinery.*"]);
  });

  it("a gift's recipient is pinged with its line (2026-12-21)", async () => {
    const pings: (string | undefined)[] = [];
    const { deps } = setup({
      text: 'give vael two ore',
      ai: clients({ name: 'give', args: { person: 'Vael', item: 'Ferrite Ore', quantity: 2 }, raw: '' }, 'Kestrel hands Vael 2× Ferrite Ore.'),
      post: async (_c, _t, _q, ping) => { pings.push(ping); return true; },
    });
    await performDo(deps);
    expect(pings).toEqual(['vael']);
  });

  it("a recipient gone by the time the line is written: posted, nobody pinged (review, 2026-12-21)", async () => {
    const pings: (string | undefined)[] = [];
    const ai = clients({ name: 'give', args: { person: 'Vael', item: 'Ferrite Ore', quantity: 2 }, raw: '' }, 'Kestrel hands Vael 2× Ferrite Ore.');
    const write = ai.narrator.detailed!;
    const { deps, db } = setup({ text: 'give vael two ore', ai, post: async (_c, _t, _q, ping) => { pings.push(ping); return true; } });
    ai.narrator.detailed = async (system, user) => { setPlayerLocation(db, 'vael', null); return write(system, user); };
    await performDo(deps);
    expect(pings).toEqual([undefined]);
  });


  it('what changed goes to the channel with the post; roleplay has none (2026-12-21)', async () => {
    const summaries: unknown[] = [];
    const post: DoFlowDeps['post'] = async (_c, _t, _q, _p, summary) => { summaries.push(summary); return true; };
    const give = clients({ name: 'give', args: { person: 'Vael', item: 'Ferrite Ore', quantity: 2 }, raw: '' }, 'Kestrel hands Vael 2× Ferrite Ore.');
    await performDo(setup({ text: 'give vael two ore', ai: give, post }).deps);
    expect(summaries).toEqual(['🎁 Kestrel → Vael · 2× Ferrite Ore']);
    summaries.length = 0;
    await performDo(setup({ text: 'wave at vael', ai: clients({ name: 'roleplay', args: { summary: 'waves at Vael.' }, raw: '' }, 'Kestrel waves at Vael across the hall.'), post }).deps);
    expect(summaries).toEqual([undefined]);
  });

  it('a story the checks drop still leaves a sentence, not just the bold line (2026-12-21, live: a gift of credits whose story never named the giver)', async () => {
    const { ch, sent } = (() => { const out: unknown[] = []; return { sent: out, ch: { isSendable: () => true, send: async (m: unknown) => { out.push(m); return { id: 'm1', channelId: 'main-complex' }; } } }; })();
    const { db, deps } = setup({
      text: 'give vael 5 credits',
      ai: clients({ name: 'give_credits', args: { person: 'Vael', amount: 5 }, raw: '' }, 'Someone in a dusty coat presses a stack of credits into waiting hands.'),
    });
    await performDo({ ...deps, post: channelPoster({ fetch: async () => ch }, db) });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ embeds: [{ description: '**💳 Kestrel → Vael · some credits**\n*Kestrel hands some credits to Vael.*' }] });
  });

  it("a plain line standing in is posted as the game wrote it: escaped once, whatever the characters are called (fifth review, 2026-12-30)", async () => {
    const { ch, sent } = (() => { const out: unknown[] = []; return { sent: out, ch: { isSendable: () => true, send: async (m: unknown) => { out.push(m); return { id: 'm1', channelId: 'main-complex' }; } } }; })();
    const { db, deps } = setup({ text: 'drop two ore', ai: clients({ name: 'drop', args: { item: 'Ferr*ite Ore', quantity: 2 }, raw: '' }, '') });
    db.prepare("UPDATE item_defs SET name = 'Ferr*ite Ore' WHERE id = 'ferrite-ore'").run();
    db.prepare("UPDATE players SET character_name = 'Kes_trel' WHERE user_id = ?").run(ACTOR);
    db.prepare("UPDATE players SET character_name = 's\\' WHERE user_id = 'vael'").run(); // as in "Kes\\_trel"
    await performDo({ ...deps, post: channelPoster({ fetch: async () => ch }, db) });
    expect(sent).toHaveLength(1);
    expect((sent[0] as { embeds: { description: string }[] }).embeds[0].description).toMatch(/\n\*Kes\\_trel drops 2× Ferr\\\*ite Ore\.\*$/);
  });

  it("a plain line is posted with no names to escape, whatever its result carries; a narrated one with them (sixth review, 2026-12-31)", async () => {
    const plain = setup({ ai: clients({ name: 'drop', args: { item: 'Ferrite Ore', quantity: 2 }, raw: '' }, '') });
    await performDo(plain.deps);
    expect(plain.keeps).toEqual([undefined]);
    const told = setup();
    await performDo(told.deps);
    expect(told.keeps).toEqual([['Kestrel', 'Ferrite Ore']]);
  });

  it('a gift through /do counts once as an exchange, both ways, and its posted line as talk for the giver (2026-12-21, review)', async () => {
    const { db, deps } = setup({
      text: 'give vael 600 credits',
      ai: clients({ name: 'give_credits', args: { person: 'Vael', amount: 600 }, raw: '' }, 'Kestrel hands Vael a heavy stack of credits.'),
    });
    addBalance(db, ACTOR, 600);
    await performDo(deps);
    expect(getBalance(db, 'vael')).toBeGreaterThanOrEqual(600);
    expect([getFamiliarity(db, ACTOR, 'vael'), getFamiliarity(db, 'vael', ACTOR)]).toEqual([13, 12]);
  });

  it('roleplay: the posted line says it all, so there is no private reply (no "Done."); if it couldn\'t be posted, the player is told', async () => {
    const wave = { text: 'wave at vael', ai: clients({ name: 'roleplay', args: { summary: 'waves at Vael.' }, raw: '' }, 'Kestrel waves at Vael across the hall.') };
    const { deps, posts } = setup(wave);
    expect(await performDo(deps)).toBe('');
    expect(posts).toHaveLength(1);

    const failed = setup({ ...wave, post: async () => false });
    expect(await performDo(failed.deps)).toBe(NOT_POSTED);
  });

  it('a /do others saw counts as talk toward those in the area, one way; one not posted counts for nothing (2026-12-21)', async () => {
    const wave = { text: 'wave at vael', ai: clients({ name: 'roleplay', args: { summary: 'waves at Vael.' }, raw: '' }, 'Kestrel waves at Vael across the hall.') };
    const seen = setup(wave);
    await performDo(seen.deps);
    expect([getFamiliarity(seen.db, ACTOR, 'vael'), getFamiliarity(seen.db, 'vael', ACTOR)]).toEqual([TALK_GAIN, 0]);
    expect(getFamiliarity(seen.db, ACTOR, 'doran')).toBe(TALK_GAIN); // named or not: here

    const unseen = setup({ ...wave, post: async () => false });
    await performDo(unseen.deps);
    expect(getFamiliarity(unseen.db, ACTOR, 'vael')).toBe(0);
  });

  it('an action with something to say still says it, posted or not', async () => {
    const { deps } = setup({ post: async () => false });
    expect(await performDo(deps)).toBe('Dropped 2× Ferrite Ore.');
  });

  it('check (2026-12-18): "what am I carrying" answers privately with /inventory\'s words; others see only the act (2026-12-19)', async () => {
    const { db, deps, posts } = setup({ text: 'what am I carrying?', ai: clients({ name: 'check', args: { what: 'inventory' }, raw: '' }, null) });
    expect(await performDoOutcome(deps)).toEqual({ reply: inventoryText(db, ACTOR) });
    expect(posts).toEqual(['main-complex: (quiet) 🎒 Kestrel rummages through a pack']);
  });

  it('a profile change (2026-12-18): the reply points to /profile and asks the command to open the editor; nothing posted', async () => {
    const { deps, posts } = setup({ text: 'change my bio', ai: clients({ name: 'edit_profile', args: {}, raw: '' }, null) });
    expect(await performDoOutcome(deps)).toEqual({ reply: TEMPLATES.profile, profileEditor: true });
    expect(posts).toEqual([]);
  });

  it('check: a map too long for one message brings its other parts along', async () => {
    const { db, deps } = setup({ text: 'show my map', ai: clients({ name: 'check', args: { what: 'map' }, raw: '' }, null) });
    for (let i = 0; i < 120; i++) {
      upsertLocation(db, { id: `far-${i}`, planet: 'retaw', place: `a-rather-distant-outpost-${i}`, name: `Outpost ${i}`, now: 0 });
      addDiscovery(db, ACTOR, `far-${i}`, NOW);
    }
    const out = await performDoOutcome(deps);
    const parts = mapParts(db, ACTOR, NOW);
    expect(parts.length).toBeGreaterThan(1);
    expect(out).toEqual({ reply: parts[0], more: parts.slice(1) });
  });

  it('the live request (2026-12-17): "book a seat on the shuttle to …" at a starport books it, privately, posting nothing', async () => {
    const ai = clients({ name: 'move', args: { destination: 'Abrogate Tavern', method: 'vehicle', manner: 'books a seat on the shuttle' }, raw: '' }, 'unused');
    const { db, deps, posts } = setup({ text: 'book a seat on the shuttle to abrogate tavern', ai });
    const port = { dest_location_id: '', flight_duration: 60_000, departure_interval: 300_000, boarding_window: 60_000, next_departure_at: NOW + 300_000, rotation: 0 };
    createRoute(db, { ...port, id: 'landing-port-36', hub_location_id: 'landing-port-36', vehicle_channel_id: 'v1' });
    createRoute(db, { ...port, id: 'abrogate-tavern', hub_location_id: 'abrogate-tavern', vehicle_channel_id: 'v2' });
    setPlayerLocation(db, ACTOR, 'landing-port-36');
    addDiscovery(db, ACTOR, 'abrogate-tavern', NOW);
    expect(await performDo(deps)).toMatch(/^Seat booked on the next shuttle to \*\*Abrogate Tavern\*\*/);
    expect(posts).toEqual([]);
    expect(getBooking(db, ACTOR)?.dest_location_id).toBe('abrogate-tavern');
    expect(JSON.parse(listAudit(db, 10).find((r) => r.kind === 'do')!.verdict!).stage).toBe('done');
  });

  it('book_shuttle, called as such, books through the whole /do too; asked again, the seat stays (review)', async () => {
    const ai = clients({ name: 'book_shuttle', args: { destination: 'Abrogate Tavern' }, raw: '' }, 'unused');
    const { db, deps, posts, tick } = setup({ text: 'catch the shuttle to abrogate tavern', ai });
    const port = { dest_location_id: '', flight_duration: 60_000, departure_interval: 300_000, boarding_window: 60_000, next_departure_at: NOW + 300_000, rotation: 0 };
    createRoute(db, { ...port, id: 'landing-port-36', hub_location_id: 'landing-port-36', vehicle_channel_id: 'v1' });
    createRoute(db, { ...port, id: 'abrogate-tavern', hub_location_id: 'abrogate-tavern', vehicle_channel_id: 'v2' });
    setPlayerLocation(db, ACTOR, 'landing-port-36');
    expect(await performDo(deps)).toMatch(/^Seat booked on the next shuttle to \*\*Abrogate Tavern\*\*/);
    tick(DO_COOLDOWN_MS);
    expect(await performDo(deps)).toMatch(/^You're already booked on the next shuttle to \*\*Abrogate Tavern\*\*/);
    expect(posts).toEqual([]);
    expect(getBooking(db, ACTOR)?.dest_location_id).toBe('abrogate-tavern');
  });

  it('a visible act (2026-12-19): looking around posts its short line quietly, once per 10 minutes, and counts for no talk', async () => {
    const ai = clients({ name: 'look', args: {}, raw: '' }, 'unused');
    // Vael is here: a posted narrated /do would count as talk toward her.
    const { db, deps, posts, tick } = setup({ text: 'look around for Vael', ai });
    addFamiliarity(db, ACTOR, 'vael', 1);
    const before = getFamiliarity(db, ACTOR, 'vael');
    expect((await performDoOutcome(deps)).reply).toMatch(/^\*\*Main Complex\*\*/);
    expect(posts).toEqual(['main-complex: (quiet) 👀 Kestrel looks around']);
    expect(getFamiliarity(db, ACTOR, 'vael')).toBe(before);
    tick(DO_COOLDOWN_MS);
    expect((await performDoOutcome(deps)).reply).toMatch(/^\*\*Main Complex\*\*/);
    expect(posts).toHaveLength(1);
    // A quiet line that couldn't be posted: the private answer still stands, with no "couldn't be posted".
    const failed = setup({ text: 'look around', ai, post: async () => false });
    expect((await performDoOutcome(failed.deps)).reply).toMatch(/^\*\*Main Complex\*\*/);
  });

  it('the live request (2026-12-17): "look vael over" shows the /look card privately; unnoticed, no words beside it', async () => {
    const ai = clients({ name: 'look_at', args: { person: 'Vael' }, raw: '' }, 'unused');
    const { deps, posts } = setup({ text: 'look vael over', ai, post: async () => false });
    const out = await performDoOutcome(deps);
    // The card is the answer: not "couldn't be posted", though nothing was.
    expect(out.reply).toBe('');
    const card = out.embeds?.[0]?.toJSON() as { title: string; description: string; footer: { text: string } };
    expect(card.title).toBe('Vael');
    expect(card.description).toBe('*No bio.*');
    expect(card.footer.text).toMatch(/^You know Vael: \d+ \([\w ]+\) · \+\d+ from this look · The Curious$/);
    expect(posts).toEqual([]);
  });

  it('a noticed look tells the player; the seen line, quiet, stands for the notice (2026-12-19)', async () => {
    const ai = clients({ name: 'look_at', args: { person: 'Vael' }, raw: '' }, 'The Curious muses at length.');
    const { db, deps, posts } = setup({ text: 'look vael over', ai });
    addFamiliarity(db, 'vael', ACTOR, 60);
    const out = await performDoOutcome(deps);
    // It counts as /look does, and no more (review, 2026-12-17): the looker's gain alone; its notice isn't talk.
    expect([getFamiliarity(db, ACTOR, 'vael'), getFamiliarity(db, 'vael', ACTOR)]).toEqual([4, 60]);
    expect(out.reply).toBe('**Vael** noticed you looking.');
    expect(out.embeds).toHaveLength(1);
    expect(posts).toEqual(['main-complex: (quiet) 👁️ Kestrel looks Vael over']);
  });

  it('other actions carry no card', async () => {
    const { deps } = setup();
    expect((await performDoOutcome(deps)).embeds).toBeUndefined();
  });

  it("gives the executor the player's questions and the commands' after-effects: a steal is confirmed, picked privately, and posts nothing", async () => {
    const asked: string[] = [];
    const { deps, posts, law } = setup({
      text: "lift something from doran's pockets",
      ai: clients({ name: 'steal', args: { person: 'Doran' }, raw: '' }, 'unused'),
      ask: { choice: async (q) => { asked.push(q); return 0; }, yesNo: async (q) => { asked.push(q); return true; } },
      rng: () => 0.1,
    });
    expect(await performDo(deps)).toBe('You lift Data Shard.');
    expect(asked).toEqual([expect.stringMatching(/^Try to steal from Doran \(<@doran>\)\?/), 'You slip a hand into their belongings — take what?']);
    expect(posts).toEqual([]);
    expect(law).toEqual([]);
  });

  it('a caught steal runs the after-effects and still posts no narration', async () => {
    const { deps, posts, law } = setup({ text: 'rob doran', ai: clients({ name: 'steal', args: { person: 'Doran' }, raw: '' }, 'unused'), rng: () => 0.9 });
    expect(await performDo(deps)).toBe("You were caught in the act! You're now wanted.");
    expect(law).toEqual(['caught kestrel robbing doran']);
    expect(posts).toEqual([]);
  });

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
    expect(await performDoOutcome(deps)).toEqual({ reply: GATE_REPLIES.off }); // no retry offered
    expect(posts).toEqual([]);
    expect(listAudit(db)).toEqual([]);
  });

  it('releases the in-flight lock after a run, even one that throws', async () => {
    const { deps, tick } = setup({ post: async () => { throw new Error('discord down'); } });
    await expect(performDo(deps)).rejects.toThrow('discord down');
    expect(await performDo(deps)).toBe(TEMPLATES.cooldown(15));
    expect(await performDoOutcome(deps)).toEqual({ reply: TEMPLATES.cooldown(15), retryAt: NOW + DO_COOLDOWN_MS });
    tick(DO_COOLDOWN_MS);
    await expect(performDo(deps)).rejects.toThrow('discord down'); // not "busy"
  });
});

describe('an empty /do: the guide (2026-12-19)', () => {
  it('/do and /i: where you are, then the guide with what you can do here; no AI, nothing posted, no wait used', async () => {
    const { db, deps, posts } = setup();
    const out = performDoGuide(db, ACTOR, 'do', NOW);
    const scene = buildDoScene(db, ACTOR, NOW)!;
    expect(out).toEqual({ reply: `${describeScene(scene)}\n\n${doGuide(db, 'do', scene)}` });
    expect(posts).toEqual([]);
    expect(listAudit(db)).toEqual([]);
    // The wait isn't used: a /do straight after runs.
    expect(await performDo(deps)).not.toMatch(/wait|second/i);
  });

  it('too long for one message: the guide comes as a second', () => {
    const db = buildWorld();
    setNarrationEnabled(db, true);
    for (let i = 0; i < 80; i++) upsertLocation(db, { id: `side-${i}`, planet: 'stellarmesh', place: `side-${i}`, name: `A Long Side Passage ${i}`, now: 0 });
    for (let i = 0; i < 80; i++) upsertEdge(db, 'main-complex', `side-${i}`, { walkSeconds: 0 });
    const scene = buildDoScene(db, ACTOR, NOW)!;
    const out = performDoGuide(db, ACTOR, 'do', NOW);
    expect(describeScene(scene).length).toBeGreaterThan(1000);
    expect(out).toEqual({ reply: describeScene(scene), more: [doGuide(db, 'do', scene)] });
  });

  it('on the move (no place): the guide alone, without where you are or what you can do here', () => {
    const { db } = setup();
    setPlayerLocation(db, ACTOR, null);
    expect(performDoGuide(db, ACTOR, 'do', NOW)).toEqual({ reply: doGuide(db, 'do', null) });
    expect(doGuide(db, 'do', null)).not.toContain('Here you can');
  });

  it('/rp and /roleplay: the guide alone', () => {
    const { db } = setup();
    expect(performDoGuide(db, ACTOR, 'rp', NOW)).toEqual({ reply: doGuide(db, 'rp', buildDoScene(db, ACTOR, NOW)) });
  });

  it('who can\'t use /do hears why instead: narration off, no character, blocked from the AI', () => {
    const { db } = setup();
    expect(performDoGuide(db, 'nobody', 'do', NOW)).toEqual({ reply: GATE_REPLIES.unregistered });
    setAiBlocked(db, ACTOR, true);
    expect(performDoGuide(db, ACTOR, 'do', NOW)).toEqual({ reply: GATE_REPLIES.blocked });
    setNarrationEnabled(db, false);
    expect(performDoGuide(db, ACTOR, 'do', NOW)).toEqual({ reply: GATE_REPLIES.off });
  });
});

describe('/rp through the flow (2026-12-19)', () => {
  it('a game action is turned down and nothing changes; roleplay posts as /do does', async () => {
    const { deps, posts } = setup({ mode: 'rp' });
    expect(await performDo(deps)).toBe(TEMPLATES.rpGameAction('drop things'));
    expect(posts).toEqual([]);
    const wave = setup({ mode: 'rp', text: 'waves', ai: clients({ name: 'roleplay', args: { summary: 'waves' }, raw: '' }, 'Kestrel waves.') });
    expect(await performDo(wave.deps)).toBe('');
    expect(wave.posts).toEqual(['main-complex: Kestrel waves.']);
    expect(wave.keeps).toEqual([['Kestrel']]); // what the narrator had to keep, to escape in its line (review, 2026-12-30)
  });
});

describe('channelPoster: posting to the place (2026-12-19)', () => {
  const channel = (sendable = true) => {
    const sent: unknown[] = [];
    return { sent, ch: { isSendable: () => sendable, send: async (o: unknown) => { sent.push(o); return { id: `m${sent.length}`, channelId: 'main-complex' }; } } };
  };
  const lines = (db: ReturnType<typeof buildWorld>) => newestSceneRows(db, 'main-complex', 8).map((r) => r.text);

  it('a narrated line goes as a card and is kept for the scene; a glance as a card of its bold icon line, kept for nothing (2026-12-29)', async () => {
    const db = buildWorld();
    setNarrationEnabled(db, true);
    const { sent, ch } = channel();
    const post = channelPoster({ fetch: async (id) => (id === 'main-complex' ? ch : null) }, db);
    expect(await post('main-complex', 'Kestrel waves.')).toBe(true);
    expect(sent[0]).toMatchObject({ embeds: [{ description: 'Kestrel waves.' }] });
    expect(await post('main-complex', '👀 Kestrel looks around', true)).toBe(true);
    expect(sent[1]).toEqual({ embeds: [{ color: NARRATION_COLOR, description: '**👀 Kestrel looks around**' }], allowedMentions: { parse: [] } });
    expect(lines(db)).toEqual(['Kestrel waves.']);
  });

  it("a line the game already escaped is posted as it is, whatever the characters are called (reviews, 2026-12-30)", async () => {
    const db = buildWorld();
    db.prepare("UPDATE players SET character_name = '\\' WHERE user_id = ?").run(ACTOR);
    db.prepare("UPDATE players SET character_name = 'a\\' WHERE user_id = 'vael'").run();
    const { sent, ch } = channel();
    const post = channelPoster({ fetch: async (id) => (id === 'main-complex' ? ch : null) }, db);
    expect(await post('main-complex', '*Kes\\_trel gives 1× Ferro\\_Ore to Va\\*el.*')).toBe(true);
    expect(sent[0]).toMatchObject({ embeds: [{ description: '*Kes\\_trel gives 1× Ferro\\_Ore to Va\\*el.*' }] });
  });

  it("a narrated /do line has the names it had to keep escaped too: items, creatures, places (review, 2026-12-30)", async () => {
    const db = buildWorld();
    const { sent, ch } = channel();
    const post = channelPoster({ fetch: async (id) => (id === 'main-complex' ? ch : null) }, db);
    expect(await post('main-complex', 'Kestrel lifts the Ferro_Ore.', false, undefined, undefined, ['Kestrel', 'Ferro_Ore'])).toBe(true);
    expect(sent[0]).toMatchObject({ embeds: [{ description: 'Kestrel lifts the Ferro\\_Ore.' }] });
  });

  it("a narrated line has every character's name escaped (review, 2026-12-30)", async () => {
    const db = buildWorld();
    db.prepare("UPDATE players SET character_name = 'Kes_trel' WHERE user_id = ?").run(ACTOR);
    const { sent, ch } = channel();
    const post = channelPoster({ fetch: async (id) => (id === 'main-complex' ? ch : null) }, db);
    expect(await post('main-complex', 'Kes_trel waves.', false, undefined, undefined, [])).toBe(true);
    expect(sent[0]).toMatchObject({ embeds: [{ description: 'Kes\\_trel waves.' }] });
  });

  it('a glance where the bot may not post cards: the signed bold line, pinging no one (review, 2026-12-30)', async () => {
    const db = buildWorld();
    const { sent, ch } = channel();
    Object.assign(ch, { guild: { members: { me: {} } }, permissionsFor: () => ({ has: () => false }) });
    const post = channelPoster({ fetch: async (id) => (id === 'main-complex' ? ch : null) }, db);
    expect(await post('main-complex', '👀 Kestrel looks around', true)).toBe(true);
    expect(sent).toEqual([{ content: `**${getWorldAiName(db)}** · **👀 Kestrel looks around**`, allowedMentions: { parse: [] } }]);
    expect(lines(db)).toEqual([]);
  });

  it("a gift's line pings its recipient, and only them, on the card (2026-12-21)", async () => {
    const db = buildWorld();
    const { sent, ch } = channel();
    const post = channelPoster({ fetch: async () => ch }, db);
    expect(await post('main-complex', 'Kestrel gives Ferrite Ore to Vael.', false, 'vael')).toBe(true);
    expect(sent[0]).toMatchObject({ content: '<@vael>', embeds: [{ description: 'Kestrel gives Ferrite Ore to Vael.' }], allowedMentions: { users: ['vael'] } });
    expect(await post('main-complex', 'Kestrel waves.')).toBe(true);
    expect(sent[1]).toMatchObject({ allowedMentions: { parse: [] } });
    expect((sent[1] as { content?: string }).content).toBeUndefined();
  });

  it('what changed goes on top of the card, above a story or a plain line; only the line below is kept for the scene (2026-12-21)', async () => {
    const db = buildWorld();
    setNarrationEnabled(db, true);
    const { sent, ch } = channel();
    const post = channelPoster({ fetch: async () => ch }, db);
    await post('main-complex', 'Kestrel hands Vael the ore.', false, undefined, '🎁 Kestrel → Vael · 2× Ferrite Ore');
    await post('main-complex', '*Kestrel gives 2× Ferrite Ore to Vael.*', false, undefined, '🎁 Kestrel → Vael · 2× Ferrite Ore');
    expect(sent[0]).toMatchObject({ embeds: [{ description: '**🎁 Kestrel → Vael · 2× Ferrite Ore**\nKestrel hands Vael the ore.' }] });
    expect(sent[1]).toMatchObject({ embeds: [{ description: '**🎁 Kestrel → Vael · 2× Ferrite Ore**\n*Kestrel gives 2× Ferrite Ore to Vael.*' }] });
    expect(lines(db)).toEqual(['Kestrel hands Vael the ore.', 'Kestrel gives 2× Ferrite Ore to Vael.']);
  });

  it('a channel that is gone, or one the bot can\'t send in: not sent', async () => {
    const db = buildWorld();
    const { sent, ch } = channel(false);
    expect(await channelPoster({ fetch: async () => { throw new Error('Unknown Channel'); } }, db)('x', 'line', true)).toBe(false);
    expect(await channelPoster({ fetch: async () => ch }, db)('main-complex', 'line', true)).toBe(false);
    expect(sent).toEqual([]);
  });
});

describe('/do in a private room (2026-12-20)', () => {
  function inDen(over: Partial<DoFlowDeps> = {}) {
    const t = setup(over);
    createRoom(t.db, { threadId: 't-den', locationId: 'main-complex', ownerId: ACTOR, name: 'The Den' });
    addRoomKey(t.db, 't-den', 'vael');
    enterRoomPresence(t.db, ACTOR, 't-den', NOW);
    enterRoomPresence(t.db, 'vael', 't-den', NOW);
    return t;
  }
  const wave = { text: 'wave at vael', ai: clients({ name: 'roleplay', args: { summary: 'waves at Vael.' }, raw: '' }, 'Kestrel waves at Vael across the room.') };

  it('the line goes to the room\'s thread; talking counts in the room', async () => {
    const t = inDen(wave);
    expect(await performDo(t.deps)).toBe('');
    expect(t.posts).toEqual(['t-den: Kestrel waves at Vael across the room.']);
    expect([getFamiliarity(t.db, ACTOR, 'vael'), getFamiliarity(t.db, ACTOR, 'doran')]).toEqual([TALK_GAIN, 0]); // Doran is outside
  });

  it('the narrator gets the room\'s own earlier lines, never the main area\'s', async () => {
    let prompt = '';
    const ai = clients({ name: 'roleplay', args: { summary: 'waves at Vael.' }, raw: '' }, 'Kestrel waves at Vael across the room.');
    ai.narrator.detailed = async (_s, user) => { prompt = user; return { text: 'Kestrel waves at Vael across the room.', moderated: false }; };
    const t = inDen({ text: 'wave at vael', ai });
    recordSceneLine(t.db, { channelId: 'main-complex', messageId: 'm1', text: 'The main hall roars with a crowd.', at: NOW - 60_000 });
    recordSceneLine(t.db, { channelId: 't-den', messageId: 'm2', text: 'A kettle ticks on the hotplate.', at: NOW - 30_000 });
    await performDo(t.deps);
    expect(prompt).toContain('A kettle ticks on the hotplate.');
    expect(prompt).not.toContain('crowd');
  });

  it('stepping out (or in) while a question waited: nothing happens, nothing is posted', async () => {
    const t = inDen({
      text: 'give vael a ration bar',
      ai: clients({ name: 'give', args: { person: 'Vael', item: 'Ferrite Ore', quantity: 1 }, raw: '' }, 'Kestrel hands Vael some ore.'),
    });
    t.deps.ask = { choice: async () => 0, yesNo: async () => { leaveRoomPresence(t.db, ACTOR); return true; } };
    expect(await performDo(t.deps)).toBe(TEMPLATES.moved);
    expect(t.posts).toEqual([]);
  });

  it('a guest whose key is taken back (or whose room locks) while a question waited: nothing happens, nothing is posted', async () => {
    for (const lose of ['revoke', 'lock'] as const) {
      const t = inDen({ text: 'give kestrel some ore', userId: 'vael' });
      t.deps.ai = clients({ name: 'give', args: { person: 'Kestrel', item: 'Ferrite Ore', quantity: 1 }, raw: '' }, 'Vael hands Kestrel some ore.');
      t.deps.ask = { choice: async () => 0, yesNo: async () => {
        if (lose === 'revoke') removeRoomKey(t.db, 't-den', 'vael'); else lockOwnerRooms(t.db, ACTOR, 'main-complex');
        return true;
      } };
      giveItem(t.db, { type: 'player', id: 'vael' }, 'ferrite-ore', 1, 0);
      expect(await performDo(t.deps), lose).toBe(TEMPLATES.moved);
      expect(t.posts).toEqual([]);
    }
  });

  it('a Try again typed in the room\'s thread counts as acting there again, after stepping out meanwhile (review)', async () => {
    const t = inDen({ ...wave, typedIn: 't-den' });
    leaveRoomPresence(t.db, ACTOR); // posted in the place's channel meanwhile
    expect(await performDo(t.deps)).toBe('');
    expect(t.posts).toEqual(['t-den: Kestrel waves at Vael across the room.']);
  });

  it('no character, typed in a room\'s thread: told to register, not about the room (review)', async () => {
    const t = inDen({ ...wave, typedIn: 't-den', userId: 'nobody' });
    expect(await performDo(t.deps)).toBe(GATE_REPLIES.unregistered);
  });

  it('typed in a room\'s thread the player is not in (locked, or no key): refused privately, nothing run or posted', async () => {
    const t = setup({ ...wave, typedIn: 't-den' });
    createRoom(t.db, { threadId: 't-den', locationId: 'main-complex', ownerId: 'vael', name: 'The Den' });
    expect(await performDo(t.deps)).toBe("You don't have a key to that room. Nothing was done.");
    expect(t.posts).toEqual([]);
    // In it: as any /do. And typed in the place's channel, or elsewhere: as before.
    addRoomKey(t.db, 't-den', ACTOR);
    enterRoomPresence(t.db, ACTOR, 't-den', NOW);
    expect(await performDo(t.deps)).toBe('');
    expect(t.posts).toEqual(['t-den: Kestrel waves at Vael across the room.']);
  });
});

describe('a newer /do stops one waiting on an answer (2026-12-21)', () => {
  /** A question that waits until answered with `answer`, or stopped (no answer). */
  function waitingAsk() {
    let answer: (v: boolean | null) => void = () => {};
    const signals: AbortSignal[] = [];
    const yesNo = (_q: string, signal?: AbortSignal) => new Promise<boolean | null>((resolve) => {
      answer = resolve;
      if (signal) { signals.push(signal); signal.addEventListener('abort', () => resolve(null), { once: true }); }
    });
    return { ask: { choice: async () => null, yesNo }, answer: (v: boolean) => answer(v), signals };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const giveCredits = clients({ name: 'give_credits', args: { person: 'Vael', amount: 20 }, raw: '' }, null);
  const wave = clients({ name: 'roleplay', args: { summary: 'Kestrel waves.' }, raw: '' }, 'Kestrel waves.');

  it('the waiting one ends as no answer, nothing given; the new one runs', async () => {
    const q = waitingAsk();
    const { db, deps, posts, tick } = setup({ text: 'give vael 20 credits', ai: giveCredits, ask: q.ask });
    const before = [getBalance(db, ACTOR), getBalance(db, 'vael')];
    const first = performDoOutcome(deps);
    await flush();
    tick(DO_COOLDOWN_MS + 1);
    const second = await performDoOutcome({ ...deps, text: 'wave', ai: wave });
    const stopped = await first;
    expect(stopped.reply).toBe(`${TEMPLATES.timedOut}\n${TEMPLATES.superseded}`);
    expect(q.signals[0].aborted).toBe(true);
    expect([getBalance(db, ACTOR), getBalance(db, 'vael')]).toEqual(before);
    expect(second.reply).toBe('');
    expect(posts.at(-1)).toContain('Kestrel waves.');
  });

  it('a list question left open (the reported case: "which of these?") ends as no answer; the new one runs', async () => {
    const signals: AbortSignal[] = [];
    const choice = (_q: string, _labels: string[], signal?: AbortSignal) => new Promise<number | null>((resolve) => {
      if (signal) { signals.push(signal); signal.addEventListener('abort', () => resolve(null), { once: true }); }
    });
    const clarify = clients({ name: 'clarify', args: { action: 'steal', options: ['Vael', 'Doran'] }, raw: '' }, null);
    const { deps, posts, tick } = setup({ text: 'give 100 credits to someone', ai: clarify, ask: { choice, yesNo: async () => null } });
    const first = performDoOutcome(deps);
    await flush();
    tick(DO_COOLDOWN_MS + 1);
    const second = await performDoOutcome({ ...deps, text: 'wave', ai: wave });
    expect((await first).reply).toBe(`${TEMPLATES.timedOut}\n${TEMPLATES.superseded}`);
    expect(signals[0].aborted).toBe(true);
    expect(second.reply).toBe('');
    expect(posts.at(-1)).toContain('Kestrel waves.');
  });

  it("one still thinking is left alone: the new one hears it's under way", async () => {
    let think: () => void = () => {};
    const slow = clients({ name: 'roleplay', args: { summary: 'Kestrel waves.' }, raw: '' }, 'Kestrel waves.');
    const answerWith = slow.narrator.withTools!;
    slow.narrator.withTools = async (...args) => { await new Promise<void>((r) => { think = r; }); return answerWith(...args); };
    const { deps, tick } = setup({ text: 'wave', ai: slow });
    const first = performDoOutcome(deps);
    await flush();
    tick(DO_COOLDOWN_MS + 1);
    expect((await performDoOutcome({ ...deps, text: 'wave again', ai: wave })).reply).toBe(TEMPLATES.busy);
    think();
    expect((await first).reply).toBe('');
  });

  it('the wait between /dos still applies, and an answer given after it stands', async () => {
    const q = waitingAsk();
    const { db, deps, tick } = setup({ text: 'give vael 20 credits', ai: giveCredits, ask: q.ask });
    const before = getBalance(db, 'vael');
    const first = performDoOutcome(deps);
    await flush();
    tick(5_000);
    expect((await performDoOutcome({ ...deps, text: 'wave', ai: wave })).reply).toBe(TEMPLATES.cooldown(10));
    expect(q.signals[0].aborted).toBe(false);
    q.answer(true);
    expect((await first).reply).not.toContain(TEMPLATES.superseded);
    expect(getBalance(db, 'vael')).toBe(before + 20);
  });

  it('an answer that came first stands, and the new one hears the first is under way', async () => {
    const q = waitingAsk();
    let narrate: () => void = () => {};
    const ai = clients({ name: 'give_credits', args: { person: 'Vael', amount: 20 }, raw: '' }, 'Kestrel hands Vael some credits.');
    const write = ai.narrator.detailed!;
    ai.narrator.detailed = async (...args) => { await new Promise<void>((r) => { narrate = r; }); return write(...args); };
    const { db, deps, tick } = setup({ text: 'give vael 20 credits', ai, ask: q.ask });
    const before = getBalance(db, 'vael');
    const first = performDoOutcome(deps);
    await flush();
    q.answer(true);
    await flush();
    tick(DO_COOLDOWN_MS + 1);
    const second = performDoOutcome({ ...deps, text: 'wave', ai: wave });
    narrate();
    expect((await second).reply).toBe(TEMPLATES.busy);
    expect((await first).reply).not.toContain(TEMPLATES.superseded);
    expect(getBalance(db, 'vael')).toBe(before + 20);
  });

  it('an answer that lands as the stop arrives stands: no "Stopped" note, the gift made', async () => {
    let signal: AbortSignal | undefined;
    // The answer is in as the stop comes: the question reports it, not "no answer".
    const ask = { choice: async () => null, yesNo: (_q: string, s?: AbortSignal) => new Promise<boolean | null>((resolve) => {
      signal = s;
      s?.addEventListener('abort', () => resolve(true), { once: true });
    }) };
    const { db, deps, tick } = setup({ text: 'give vael 20 credits', ai: giveCredits, ask });
    const before = getBalance(db, 'vael');
    const first = performDoOutcome(deps);
    await flush();
    tick(DO_COOLDOWN_MS + 1);
    await performDoOutcome({ ...deps, text: 'wave', ai: wave });
    expect(signal?.aborted).toBe(true);
    expect((await first).reply).not.toContain(TEMPLATES.superseded);
    expect(getBalance(db, 'vael')).toBe(before + 20);
  });

  it("a new /do over its limit leaves the waiting one alone (review)", async () => {
    const q = waitingAsk();
    const { db, deps, tick } = setup({ text: 'give vael 20 credits', ai: giveCredits, ask: q.ask });
    setNarrationPlayerHourly(db, 1);
    const before = getBalance(db, 'vael');
    const first = performDoOutcome(deps);
    await flush();
    tick(DO_COOLDOWN_MS + 1);
    expect((await performDoOutcome({ ...deps, text: 'wave', ai: wave })).reply).toBe(GATE_REPLIES.limit);
    expect(q.signals[0].aborted).toBe(false);
    q.answer(true);
    expect((await first).reply).not.toContain(TEMPLATES.superseded);
    expect(getBalance(db, 'vael')).toBe(before + 20);
  });

  it("one that won't let go within 5 s: the new one hears it's still under way", async () => {
    // The trade's question ends only well after it's told to stop.
    let late: () => void = () => {};
    const { deps, tick } = setup({
      text: 'trade doran my ore for his data shard',
      ai: clients({ name: 'trade', args: { person: 'Doran', offer: 'Ferrite Ore', want: 'Data Shard' }, raw: '' }, null),
    });
    deps.hooks = { ...deps.hooks, askOther: () => new Promise((resolve) => { late = () => resolve('timeout'); }) };
    vi.useFakeTimers();
    try {
      const first = performDoOutcome(deps);
      await vi.advanceTimersByTimeAsync(0);
      tick(DO_COOLDOWN_MS + 1);
      const second = performDoOutcome({ ...deps, text: 'wave', ai: wave });
      await vi.advanceTimersByTimeAsync(SUPERSEDE_WAIT_MS + 1);
      expect((await second).reply).toBe(TEMPLATES.busy);
      late();
      // It was stopped by another action, even though that one then gave up waiting.
      expect((await first).reply).toBe(`The trade offer expired.\n${TEMPLATES.superseded}`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a trade offer waiting on the other player is withdrawn, its question stopped", async () => {
    const signals: AbortSignal[] = [];
    const { deps, law, tick } = setup({
      text: 'trade doran my ore for his data shard',
      ai: clients({ name: 'trade', args: { person: 'Doran', offer: 'Ferrite Ore', want: 'Data Shard' }, raw: '' }, null),
    });
    deps.hooks = {
      ...deps.hooks,
      askOther: (_u, _l, _q, _t, signal) => new Promise((resolve) => {
        if (signal) { signals.push(signal); signal.addEventListener('abort', () => resolve('timeout'), { once: true }); }
      }),
    };
    const first = performDoOutcome(deps);
    await flush();
    tick(DO_COOLDOWN_MS + 1);
    await performDoOutcome({ ...deps, text: 'wave', ai: wave });
    expect((await first).reply).toBe(`The trade offer expired.\n${TEMPLATES.superseded}`);
    expect(signals[0].aborted).toBe(true);
    expect(law).toEqual([]);
  });
});
