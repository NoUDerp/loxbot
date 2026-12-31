import { NARRATION_COLOR } from '../discord/aiIdentity.js';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { createPlayer } from '../db/repositories/players.js';
import { defineItem } from '../db/repositories/itemDefs.js';
import { getStack } from '../db/repositories/inventoryStacks.js';
import { addRoomKey, createRoom } from '../db/repositories/rooms.js';
import { lastStealAt } from '../db/repositories/theftLog.js';
import { giveItem } from '../world/inventory.js';
import { enterRoomPresence, leaveRoomPresence } from '../world/roomPresence.js';

// /give, /trade and /steal follow the room (2026-12-20), run as Discord runs them.
let db: Database.Database;
vi.mock('../db/connection.js', () => ({ getDb: () => db }));
const prompt = vi.hoisted(() => ({ askChoice: vi.fn(), askYesNo: vi.fn() }));
vi.mock('../discord/reactionPrompt.js', () => prompt);
const law = vi.hoisted(() => ({ afterCaughtStealing: vi.fn(async () => {}), discordLawSinks: vi.fn(() => ({})) }));
vi.mock('../discord/lawEffects.js', () => law);

const { default: give } = await import('./give.js');
const { default: trade } = await import('./trade.js');
const { default: steal } = await import('./steal.js');
const { default: interactionCreate } = await import('../events/interactionCreate.js');

beforeEach(() => {
  db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 'dock', planet: 'P', place: 'dock', name: 'Dock', now: 0 });
  defineItem(db, { id: 'ore', name: 'Ore', description: '', rarity: 'common', value: 1, kind: 'material', is_unique: 0 });
  for (const [id, name] of [['u1', 'Kestrel'], ['u2', 'Vael'], ['u3', 'Doran']]) {
    createPlayer(db, { userId: id, characterName: name, species: 's', locationId: 'dock', now: 0 });
    giveItem(db, { type: 'player', id }, 'ore', 5, 0);
  }
  createRoom(db, { threadId: 'den', locationId: 'dock', ownerId: 'u1', name: 'Den' });
  addRoomKey(db, 'den', 'u2');
  // Kestrel and Vael in the Den; Doran out in the main area.
  enterRoomPresence(db, 'u1', 'den', 0);
  enterRoomPresence(db, 'u2', 'den', 0);
  prompt.askChoice.mockReset().mockResolvedValue('stack:ore');
  prompt.askYesNo.mockReset().mockResolvedValue(true);
  law.afterCaughtStealing.mockClear();
});
afterEach(() => vi.restoreAllMocks());

const ore = (id: string) => getStack(db, 'player', id, 'ore')?.quantity ?? 0;
function run(as: string, channelId: string, other: string, extra: Record<string, unknown> = {}) {
  const user = (id: string) => ({ id, username: id, toString: () => `<@${id}>` });
  const interaction = {
    guildId: 'g1', channelId, user: user(as), client: {}, guild: null,
    options: {
      getUser: () => user(other),
      getString: (k: string) => (extra[k] as string | undefined) ?? null,
      getInteger: (k: string) => (extra[k] as number | undefined) ?? null,
    },
    editReply: vi.fn(async () => {}),
    followUp: vi.fn(async () => {}),
  };
  const last = () => (interaction.editReply.mock.calls.at(-1) as unknown as [{ content: string }])[0].content;
  return { interaction: interaction as never, last, followUp: interaction.followUp };
}
const TRADE = { 'want-item': 'ore', 'want-qty': 1 };

describe('/give follows the room', () => {
  it('gives to someone in the same room', async () => {
    const r = run('u1', 'den', 'u2');
    await give.execute(r.interaction);
    expect(r.last()).toBe('You give Ore to <@u2>.');
    expect([ore('u1'), ore('u2')]).toEqual([4, 6]);
  });

  it("refuses someone out in the main area, before asking what to give, and never names the room", async () => {
    const r = run('u1', 'den', 'u3');
    await give.execute(r.interaction);
    expect(r.last()).toBe("They aren't here with you.");
    expect(prompt.askChoice).not.toHaveBeenCalled();
    expect(ore('u3')).toBe(5);
  });

  it('someone who steps out while you choose gets nothing', async () => {
    prompt.askChoice.mockImplementation(async () => { leaveRoomPresence(db, 'u2'); return 'stack:ore'; });
    const r = run('u1', 'den', 'u2');
    await give.execute(r.interaction);
    expect(r.last()).toBe("Cannot give: They aren't here with you.");
    expect([ore('u1'), ore('u2')]).toEqual([5, 5]);
  });

  it("is refused when typed in a room's thread you aren't in", async () => {
    const r = run('u3', 'den', 'u1');
    await give.execute(r.interaction);
    expect(r.last()).toBe("You don't have a key to that room. Nothing was done.");
    expect(prompt.askChoice).not.toHaveBeenCalled();
  });
});

describe("/trade's question shows names as typed (sixth review, 2026-12-31)", () => {
  it('the offerer and both items', async () => {
    db.prepare("UPDATE players SET character_name = 'Kes_trel' WHERE user_id = 'u1'").run();
    db.prepare("UPDATE item_defs SET name = 'O**re' WHERE id = 'ore'").run();
    await trade.execute(run('u1', 'den', 'u2', TRADE).interaction);
    expect(prompt.askYesNo.mock.calls[0]?.[1]).toBe('Kes\\_trel offers **1× O\\*\\*re** for your **1× O\\*\\*re**. Accept?');
  });
});

describe('/trade follows the room', () => {
  it('trades with someone in the same room; the question goes where it was typed', async () => {
    const r = run('u1', 'den', 'u2', TRADE);
    await trade.execute(r.interaction);
    expect(prompt.askYesNo).toHaveBeenCalledTimes(1);
    expect(r.last()).toBe('Trade complete: <@u1> ↔ <@u2>.');
    // The public result is a card with its icon line, pinging no one (2026-12-28, review).
    expect(r.followUp).toHaveBeenCalledWith(expect.objectContaining({
      allowedMentions: { parse: [] },
      embeds: [expect.objectContaining({ description: expect.stringMatching(/^\*\*🔄 .+ ⇄ .+ · \d+× .+ for \d+× .+\*\*\nTrade complete: <@u1> ↔ <@u2>\.$/) })],
    }));
  });

  it('refuses someone in another area before any question is posted', async () => {
    const r = run('u1', 'den', 'u3', TRADE);
    await trade.execute(r.interaction);
    expect(r.last()).toBe("They aren't here with you.");
    expect(prompt.askChoice).not.toHaveBeenCalled();
    expect(prompt.askYesNo).not.toHaveBeenCalled();
  });

  it('fails if the other steps out before answering, and says so to both', async () => {
    prompt.askYesNo.mockImplementation(async () => { leaveRoomPresence(db, 'u2'); return true; });
    const r = run('u1', 'den', 'u2', { ...TRADE, 'offer-qty': 2 });
    await trade.execute(r.interaction);
    expect(r.last()).toBe("Trade failed: They aren't here with you.");
    // A card too, as a done trade, pinging no one; in the third person, the reason only in the private reply (review, 2026-12-30).
    expect(r.followUp).toHaveBeenCalledWith({ embeds: [{ color: NARRATION_COLOR, description: 'The trade between Kestrel and Vael fell through.' }], allowedMentions: { parse: [] } });
    expect([ore('u1'), ore('u2')]).toEqual([5, 5]);
  });

  it("a failed trade's card escapes the names (review, 2026-12-30)", async () => {
    db.prepare("UPDATE players SET character_name = 'Kes_trel' WHERE user_id = 'u1'").run();
    db.prepare("UPDATE players SET character_name = 'Va_el' WHERE user_id = 'u2'").run();
    prompt.askYesNo.mockImplementation(async () => { leaveRoomPresence(db, 'u2'); return true; });
    const r = run('u1', 'den', 'u2', { ...TRADE, 'offer-qty': 2 });
    await trade.execute(r.interaction);
    expect(r.followUp).toHaveBeenCalledWith(expect.objectContaining({ embeds: [{ color: NARRATION_COLOR, description: 'The trade between Kes\\_trel and Va\\_el fell through.' }] }));
  });

  it('the other stepping out while you choose your offer: no question is posted (review)', async () => {
    prompt.askChoice.mockImplementation(async () => { leaveRoomPresence(db, 'u2'); return 'stack:ore'; });
    const r = run('u1', 'den', 'u2', TRADE);
    await trade.execute(r.interaction);
    expect(r.last()).toBe("They aren't here with you.");
    expect(prompt.askYesNo).not.toHaveBeenCalled();
  });

  it('you stepping out before they answer ends it, even if both went together (review)', async () => {
    for (const leaving of [['u1'], ['u1', 'u2']]) {
      prompt.askYesNo.mockImplementation(async () => { for (const id of leaving) leaveRoomPresence(db, id); return true; });
      enterRoomPresence(db, 'u1', 'den', 0);
      enterRoomPresence(db, 'u2', 'den', 0);
      const r = run('u1', 'den', 'u2', TRADE);
      await trade.execute(r.interaction);
      expect(r.last()).toBe("Trade failed: you've moved since the offer.");
      expect([ore('u1'), ore('u2')]).toEqual([5, 5]);
    }
  });

  it('the other stepping into a room before answering ends it (review)', async () => {
    leaveRoomPresence(db, 'u1');
    leaveRoomPresence(db, 'u2');
    prompt.askYesNo.mockImplementation(async () => { enterRoomPresence(db, 'u2', 'den', 1); return true; });
    const r = run('u1', 'dock', 'u2', TRADE);
    await trade.execute(r.interaction);
    expect(r.last()).toBe("Trade failed: They aren't here with you.");
    expect([ore('u1'), ore('u2')]).toEqual([5, 5]);
  });

  it("is refused when typed in a room's thread you aren't in: no question posted there", async () => {
    const r = run('u3', 'den', 'u1', TRADE);
    await trade.execute(r.interaction);
    expect(r.last()).toBe("You don't have a key to that room. Nothing was done.");
    expect(prompt.askYesNo).not.toHaveBeenCalled();
  });
});

describe('/steal follows the room', () => {
  it('steals from someone in the same room', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const r = run('u1', 'den', 'u2');
    await steal.execute(r.interaction);
    expect(r.last()).toBe('You lift Ore.');
    expect([ore('u1'), ore('u2')]).toEqual([6, 4]);
  });

  it('refuses someone in another area: no roll, no record, no alarm', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.99); // would be caught
    const r = run('u1', 'den', 'u3');
    await steal.execute(r.interaction);
    expect(r.last()).toBe("They aren't here with you.");
    expect(lastStealAt(db, 'u1')).toBeUndefined();
    expect(law.afterCaughtStealing).not.toHaveBeenCalled();
  });

  it('a victim who steps out while you pick keeps everything', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    prompt.askChoice.mockImplementation(async () => { leaveRoomPresence(db, 'u2'); return 'stack:ore'; });
    const r = run('u1', 'den', 'u2');
    await steal.execute(r.interaction);
    expect(r.last()).toBe('It slips away: They slipped away before you could.');
    expect([ore('u1'), ore('u2')]).toEqual([5, 5]);
  });

  it("is refused when typed in a room's thread you aren't in", async () => {
    const r = run('u3', 'den', 'u1');
    await steal.execute(r.interaction);
    expect(r.last()).toBe("You don't have a key to that room. Nothing was done.");
    expect(lastStealAt(db, 'u3')).toBeUndefined();
  });
});

describe('their own answers come first (review)', () => {
  it('yourself, or no character, is not "They aren\'t here with you."', async () => {
    const self = run('u1', 'den', 'u1', TRADE);
    await trade.execute(self.interaction);
    expect(self.last()).toBe("You can't trade with yourself.");
    const thief = run('u1', 'den', 'u1');
    await steal.execute(thief.interaction);
    expect(thief.last()).toBe("You can't steal from yourself.");
    db.prepare("UPDATE players SET state = 'retired' WHERE user_id = 'u3'").run();
    for (const [cmd, words] of [[trade, 'You must be at a location to trade.'], [steal, 'You must be at a location to steal.']] as const) {
      for (const who of ['nobody', 'u3']) { // no character, or a retired one
        const r = run(who, 'dock', 'u2', TRADE);
        await cmd.execute(r.interaction);
        expect(r.last()).toBe(words);
      }
    }
  });
});

it("a thief caught in a room: the law's announcement still goes to the place's channel", async () => {
  vi.spyOn(Math, 'random').mockReturnValue(0.99);
  const r = run('u1', 'den', 'u2');
  await steal.execute(r.interaction);
  expect(r.last()).toBe('You were caught in the act!');
  expect(law.afterCaughtStealing).toHaveBeenCalledWith(db, expect.anything(), 'u1', 'u2', 'dock');
});

it("through the router: /give typed in the place's channel takes you out of the room first, so someone in it is out of reach", async () => {
  const r = run('u1', 'dock', 'u2');
  const i = r.interaction as unknown as Record<string, unknown>;
  Object.assign(i, {
    commandName: 'give', replied: false, deferred: false, client: { commands: new Map([['give', give]]) },
    isAutocomplete: () => false, isChatInputCommand: () => true, isMessageContextMenuCommand: () => false, isButton: () => false,
    deferReply: vi.fn(async () => {}), reply: vi.fn(async () => {}),
  });
  await interactionCreate.execute(i);
  expect(r.last()).toBe("They aren't here with you.");
  expect([ore('u1'), ore('u2')]).toEqual([5, 5]);
});

it('the three commands say "someone here with you"', () => {
  for (const c of [give, trade, steal]) expect(c.data.toJSON().description).toMatch(/someone here with you\.$/);
});
