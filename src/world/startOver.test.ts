import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { addSpecies } from '../db/repositories/species.js';
import { setSpawnLocationId, setPrisonPlanet, addPrisonCell } from '../db/repositories/config.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { getPlayer, getBalance, addBalance, setImprisoned } from '../db/repositories/players.js';
import { createInstance } from '../db/repositories/itemInstances.js';
import { createTransit } from '../db/repositories/transits.js';
import { addPassenger, createFlight } from '../db/repositories/flights.js';
import { createRoute } from '../db/repositories/transitRoutes.js';
import { upsertWanted } from '../db/repositories/wanted.js';
import { registerCharacter } from '../commands/register.js';
import { KEPT_TABLES, WIPED_TABLES, startOver, startOverProblem } from './startOver.js';
import { newestSceneRows, recordSceneLine } from '../db/repositories/sceneLines.js';

const DAY = 24 * 60 * 60 * 1000;
const LATER = 1000;

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  addSpecies(db, 'vulpine');
  addSpecies(db, 'corvid');
  upsertLocation(db, { id: 'spawn', planet: 'abrogate', place: 'dock', name: 'abrogate-dock', now: 1 });
  upsertLocation(db, { id: 'far', planet: 'abrogate', place: 'market', name: 'abrogate-market', now: 1 });
  setSpawnLocationId(db, 'spawn');
  expect(registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: 1, profile: { bio: 'A fox.', origin: 'Belt', demeanor: 'Calm' } }, () => 0).ok).toBe(true);
  return db;
}

const fresh = { userId: 'u1', name: 'Mira', species: 'corvid', now: LATER, profile: { bio: 'A crow.' } };

/** Every table with a column that names a player. */
function playerTables(db: Database.Database): string[] {
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => t.name);
  return tables.filter((t) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[])
    .some((c) => /(^|_)(user|owner|holder|player|thief|victim|accuser|target)_id$/.test(c.name))).sort();
}

describe('startOver — what a fresh start clears', () => {
  it('names every table that holds a player as either wiped or kept', () => {
    const db = world();
    expect([...WIPED_TABLES, ...KEPT_TABLES].sort()).toEqual(playerTables(db));
  });

  it("their ships' holds go too, and no one else's (2026-12-21)", () => {
    const db = world();
    const ship = createInstance(db, 'scout', 'player', 'u1', '[]');
    const other = createInstance(db, 'scout', 'player', 'u2', '[]');
    const dropped = createInstance(db, 'scout', 'location', 'far', '[]');
    for (const s of [ship, other, dropped]) {
      db.prepare("INSERT INTO inventory_stacks VALUES ('ship', ?, 'ore', 3)").run(String(s));
      createInstance(db, 'blade', 'ship', String(s), '[]');
    }
    expect(startOver(db, fresh, () => 0)).toMatchObject({ ok: true });
    expect(db.prepare("SELECT holder_id FROM inventory_stacks WHERE holder_type = 'ship' ORDER BY holder_id").pluck().all()).toEqual([String(other), String(dropped)]);
    expect(db.prepare("SELECT holder_id FROM item_instances WHERE holder_type = 'ship' ORDER BY holder_id").pluck().all()).toEqual([String(other), String(dropped)]);
  });

  it("their own lines in the scene go; the narration and others' lines stay (story memory, 2026-12-27)", () => {
    const db = world();
    recordSceneLine(db, { channelId: 'spawn', messageId: 'l1', text: 'Old: Hello.', at: 1, kind: 'player', authorId: 'u1' });
    recordSceneLine(db, { channelId: 'spawn', messageId: 'l2', text: 'Old waves.', at: 2 });
    recordSceneLine(db, { channelId: 'spawn', messageId: 'l3', text: 'Kes: Hi.', at: 3, kind: 'player', authorId: 'u2' });
    expect(startOver(db, fresh, () => 0)).toMatchObject({ ok: true });
    expect(newestSceneRows(db, 'spawn', 5).map((r) => r.text)).toEqual(['Old waves.', 'Kes: Hi.']);
  });

  it('keeps a player\'s "off" for character posts: a new character does not switch it back on', () => {
    const db = world();
    db.prepare("UPDATE players SET post_as_character = 0 WHERE user_id = 'u1'").run();
    expect(startOver(db, fresh, () => 0)).toMatchObject({ ok: true });
    expect(getPlayer(db, 'u1')?.post_as_character).toBe(0);
  });

  it('deletes the old character and makes the new one at spawn, with a fresh profile and the starter money', () => {
    const db = world();
    const p = () => getPlayer(db, 'u1')!;
    db.prepare("UPDATE players SET current_location_id = 'far', narration_language = 'German', profile_screen = '{}', post_as_character = 1 WHERE user_id = 'u1'").run();
    addBalance(db, 'u1', 5000);
    db.prepare("INSERT INTO inventory_stacks VALUES ('player','u1','ore',3), ('player','u2','ore',1)").run();
    db.prepare("INSERT INTO item_instances (item_id, holder_type, holder_id) VALUES ('blade','player','u1'), ('blade','location','far')").run();
    db.prepare("INSERT INTO player_discoveries VALUES ('u1','far',1), ('u2','far',1)").run();
    db.prepare("INSERT INTO mining_sessions VALUES ('u1','far','ore','hand',1,2,0.5)").run();
    db.prepare("INSERT INTO rooms VALUES ('t1','far','u1','Den',1), ('t2','far','u2','Nest',0)").run();
    db.prepare("INSERT INTO room_keys VALUES ('t1','u2'), ('t2','u1'), ('t2','u3')").run();
    db.prepare("INSERT INTO character_posts VALUES ('m1','u1','c1',1)").run();
    db.prepare("INSERT INTO player_drip VALUES ('u1',5,40)").run();
    db.prepare("INSERT INTO player_skills VALUES ('u1','perception',60), ('u2','perception',30)").run();
    db.prepare("INSERT INTO shuttle_bookings VALUES ('u1','port','dock',1), ('u2','port','dock',1)").run();
    // A seat on a shuttle still boarding goes too; others' seats stay (review, 2026-12-17).
    createFlight(db, { route_id: 'port', kind: 'scheduled', phase: 'boarding', depart_at: LATER * 2, arrive_at: LATER * 3, message_id: null });
    addPassenger(db, 'port', 'u1');
    addPassenger(db, 'port', 'u2');
    db.prepare("INSERT INTO skill_gains VALUES ('u1','perception','explore','far','',1,1), ('u2','perception','explore','far','',1,1), ('u2','perception','look','u1','2026-12-17',1,4)").run();
    // Knowing and being known (2026-12-17): u1 knows u2 and u3; u2 and u3 know u1; u2 knows u3.
    db.prepare("INSERT INTO familiarity VALUES ('u1','u2',40), ('u1','u3',10), ('u2','u1',30), ('u3','u1',20), ('u2','u3',25)").run();
    db.prepare("INSERT INTO familiarity_gains VALUES ('u1','u2','look','2026-12-17','2026-12-17',1,4), ('u2','u1','together','2026-12-17T12','2026-12-17',1,3), ('u2','u3','together','2026-12-17T12','2026-12-17',1,3)").run();
    db.prepare("INSERT INTO scene_activity VALUES ('far','u1','far',1), ('far','u2','far',1)").run();

    const out = startOver(db, fresh, () => 0);
    expect(out).toMatchObject({ ok: true, spawnId: 'spawn', oldLocationId: 'far', oldRoomThreads: ['t1'], guestRoomThreads: ['t2'] });
    expect(p()).toMatchObject({
      character_name: 'Mira', species: 'corvid', current_location_id: 'spawn', state: 'active', created_at: LATER,
      bio: 'A crow.', origin: null, demeanor: null, profile_screen: null,
      narration_language: 'German', // the person's language, not the character's
      post_as_character: 1, // and the person's choice about character posts
    });
    expect(getBalance(db, 'u1')).toBe(1000);
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    expect(count("SELECT count(*) n FROM inventory_stacks WHERE holder_id = 'u1'")).toBe(0);
    expect(count("SELECT count(*) n FROM player_skills WHERE user_id = 'u1'")).toBe(0); // Perception starts afresh
    expect(count("SELECT count(*) n FROM skill_gains WHERE user_id = 'u1'")).toBe(0);
    expect(count("SELECT count(*) n FROM player_skills WHERE user_id = 'u2'")).toBe(1);
    expect(count("SELECT count(*) n FROM shuttle_bookings WHERE user_id = 'u1'")).toBe(0);
    expect(count("SELECT count(*) n FROM shuttle_bookings WHERE user_id = 'u2'")).toBe(1);
    expect(db.prepare('SELECT user_id FROM flight_passengers').all()).toEqual([{ user_id: 'u2' }]);
    expect(count("SELECT count(*) n FROM skill_gains WHERE key = 'u1'")).toBe(0); // others' looks at the old character
    expect(count("SELECT count(*) n FROM skill_gains WHERE user_id = 'u2'")).toBe(1);
    // A stranger to everyone, and everyone to it: both directions go; others' knowing of each other stays.
    expect(db.prepare('SELECT user_id, other_id, points FROM familiarity').all()).toEqual([{ user_id: 'u2', other_id: 'u3', points: 25 }]);
    expect(db.prepare('SELECT user_id, other_id FROM familiarity_gains').all()).toEqual([{ user_id: 'u2', other_id: 'u3' }]);
    expect(db.prepare('SELECT user_id FROM scene_activity').all()).toEqual([{ user_id: 'u2' }]);
    expect(count("SELECT count(*) n FROM inventory_stacks WHERE holder_id = 'u2'")).toBe(1);
    expect(count("SELECT count(*) n FROM item_instances WHERE holder_type = 'player'")).toBe(0);
    expect(count('SELECT count(*) n FROM item_instances')).toBe(1);
    expect(count("SELECT count(*) n FROM player_discoveries WHERE user_id = 'u1'")).toBe(0);
    expect(count("SELECT count(*) n FROM player_discoveries WHERE user_id = 'u2'")).toBe(1);
    expect(count("SELECT count(*) n FROM mining_sessions")).toBe(0);
    expect(db.prepare('SELECT thread_id FROM rooms').all()).toEqual([{ thread_id: 't2' }]);
    expect(db.prepare('SELECT thread_id, user_id FROM room_keys').all()).toEqual([{ thread_id: 't2', user_id: 'u3' }]);
    expect(count('SELECT count(*) n FROM character_posts')).toBe(1); // a moderation record
    expect(count('SELECT earned n FROM player_drip')).toBe(40); // a rate limit
  });

  it('changes nothing when the new character is refused (a bad name, or no spawn)', () => {
    const db = world();
    addBalance(db, 'u1', 5000);
    db.prepare("INSERT INTO inventory_stacks VALUES ('player','u1','ore',3)").run();
    expect(startOver(db, { ...fresh, name: 'Heil Hitler' }, () => 0)).toMatchObject({ ok: false, message: expect.stringMatching(/name/) });
    setSpawnLocationId(db, 'gone');
    expect(startOver(db, fresh, () => 0)).toMatchObject({ ok: false, message: expect.stringMatching(/starting location/) });
    expect(getPlayer(db, 'u1')).toMatchObject({ character_name: 'Loxen', bio: 'A fox.' });
    expect(getBalance(db, 'u1')).toBe(6000);
    expect((db.prepare('SELECT quantity FROM inventory_stacks').get() as { quantity: number }).quantity).toBe(3);
  });
});

describe('startOverProblem — no escaping the law', () => {
  it('lets a settled character start over at any time, even just after being made (no wait: the user\'s call)', () => {
    const db = world();
    expect(startOverProblem(db, 'u1', 2)).toBeNull();
    expect(startOver(db, { ...fresh, now: 2 }, () => 0).ok).toBe(true);
    expect(startOverProblem(db, 'u1', 3)).toBeNull();
    expect(startOverProblem(db, 'nobody', LATER)).toMatch(/no character/);
  });

  it('refuses while travelling, aboard a flight, held in a cell or wanted, and checks again at the end', () => {
    for (const [why, set] of [
      [/travel/, (db: Database.Database) => createTransit(db, { user_id: 'u1', from_id: 'spawn', to_id: 'far', method: 'walk', depart_at: 1, arrive_at: LATER * 2 })],
      [/flight/, (db: Database.Database) => {
        createRoute(db, { id: 'r1', hub_location_id: 'r1', dest_location_id: 'far', vehicle_channel_id: 'v1', flight_duration: 60, departure_interval: 300, boarding_window: 30, next_departure_at: 1 });
        createFlight(db, { route_id: 'r1', kind: 'scheduled', phase: 'in_flight', depart_at: 1, arrive_at: LATER * 2, message_id: null });
        addPassenger(db, 'r1', 'u1');
      }],
      [/cell/, (db: Database.Database) => setImprisoned(db, 'u1', true, 'theft')],
      [/wanted/, (db: Database.Database) => upsertWanted(db, { user_id: 'u1', crime: 'theft', finable: 1, fine: 10, victim_id: null, wanted_until: LATER + DAY, since: 1 })],
    ] as const) {
      const db = world();
      set(db);
      expect(startOverProblem(db, 'u1', LATER)).toMatch(why);
      expect(startOver(db, fresh, () => 0)).toMatchObject({ ok: false, message: expect.stringMatching(why) });
      expect(getPlayer(db, 'u1')?.character_name).toBe('Loxen');
    }
  });

  it('a character made again after leaving the server is dated from then (review)', () => {
    const db = world();
    db.prepare("UPDATE players SET state = 'retired' WHERE user_id = 'u1'").run();
    expect(registerCharacter(db, { userId: 'u1', name: 'Loxen', species: 'vulpine', now: LATER }, () => 0).ok).toBe(true);
    expect(getPlayer(db, 'u1')?.created_at).toBe(LATER);
  });

  it('a wanted mark that has run out does not count', () => {
    const db = world();
    upsertWanted(db, { user_id: 'u1', crime: 'theft', finable: 1, fine: 10, victim_id: null, wanted_until: LATER - 1, since: 1 });
    expect(startOverProblem(db, 'u1', LATER)).toBeNull();
  });

  it('a character who starts in a cell can start over once released', () => {
    const db = world();
    upsertLocation(db, { id: 'cell', planet: 'gaol', place: 'cell', name: 'gaol-cell', now: 1 });
    setPrisonPlanet(db, 'gaol');
    addPrisonCell(db, 'cell');
    setImprisoned(db, 'u1', false, null);
    expect(startOver(db, fresh, () => 0)).toMatchObject({ ok: true, spawnId: 'cell', imprisoned: true });
    expect(startOverProblem(db, 'u1', LATER * 2)).toMatch(/cell/);
  });
});
