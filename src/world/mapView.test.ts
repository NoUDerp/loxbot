import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation } from '../db/repositories/locations.js';
import { upsertEdge } from '../db/repositories/routes.js';
import { createPlayer } from '../db/repositories/players.js';
import { upsertCondition } from '../db/repositories/weatherConditions.js';
import { setLocationWeather } from '../db/repositories/locationWeather.js';
import { addDiscovery } from '../db/repositories/playerDiscoveries.js';
import { buildMapModel, renderMapText, splitForDiscord } from './mapView.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  upsertLocation(db, { id: 't', planet: 'abrogate', place: 'tavern', name: 'abrogate-tavern', now: 1 });
  upsertLocation(db, { id: 'm', planet: 'abrogate', place: 'mine', name: 'abrogate-mine', now: 1 });
  upsertLocation(db, { id: 'k', planet: 'kepler', place: 'dock', name: 'kepler-dock', now: 1 });
  // explicit open edge with 0s base walk time, preserving the "instant same-planet neighbor" intent
  upsertEdge(db, 't', 'm', { methods: 'walk', walkSeconds: 0 });
  createPlayer(db, { userId: 'u1', characterName: 'Loxen', species: 'vulpine', locationId: 't', now: 1 });
  // discovered: tavern (current), mine (neighbor same planet), dock (far)
  addDiscovery(db, 'u1', 't', 1);
  addDiscovery(db, 'u1', 'm', 1);
  addDiscovery(db, 'u1', 'k', 1);
  return db;
}

describe('buildMapModel', () => {
  it('returns null for a non-registered user', () => {
    const db = world();
    expect(buildMapModel(db, 'nobody', 1000)).toBeNull();
  });

  it('groups discovered locations by planet and marks current', () => {
    const db = world();
    const model = buildMapModel(db, 'u1', 1000)!;
    expect(model.characterName).toBe('Loxen');
    expect(model.currentLocationName).toBe('abrogate-tavern');
    const abrogate = model.planets.find((p) => p.planet === 'abrogate')!;
    expect(abrogate.entries.find((e) => e.id === 't')!.isCurrent).toBe(true);
    // mine is a same-planet neighbor → instant (0s)
    const mine = abrogate.entries.find((e) => e.id === 'm')!;
    expect(mine.travel).toBe(0);
    // kepler-dock is far (different planet, not a neighbor) → no travel
    const dock = model.planets.find((p) => p.planet === 'kepler')!.entries.find((e) => e.id === 'k')!;
    expect(dock.travel).toBeNull();
  });

  it('marks a location murky when its weather discovery_modifier is below threshold', () => {
    const db = world();
    upsertCondition(db, { name: 'storm', emoji: '⛈', travel_multiplier: 1, blocks_travel: 0, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 0.3, description: '' });
    setLocationWeather(db, 'm', 'storm', 1); // mine is stormy, modifier 0.3 < default 0.5
    const model = buildMapModel(db, 'u1', 1000)!;
    const mine = model.planets.find((p) => p.planet === 'abrogate')!.entries.find((e) => e.id === 'm')!;
    expect(mine.detail).toBe('murky');
    expect(mine.weather).toBeNull();
  });

  it('renders blocked travel for a blocking-weather neighbor', () => {
    const db = world();
    upsertCondition(db, { name: 'blizzard', emoji: '❄', travel_multiplier: 1, blocks_travel: 1, combat_modifier: 1, loot_modifier: 1, discovery_modifier: 1, description: '' });
    setLocationWeather(db, 'm', 'blizzard', 1);
    const model = buildMapModel(db, 'u1', 1000)!;
    const mine = model.planets.find((p) => p.planet === 'abrogate')!.entries.find((e) => e.id === 'm')!;
    expect(mine.travel).toBe('blocked');
  });

  it('reports in-transit status', () => {
    const db = world();
    // put the player in transit: null location + a transit row
    db.prepare('UPDATE players SET current_location_id = NULL WHERE user_id = ?').run('u1');
    db.prepare('INSERT INTO transits (user_id, from_id, to_id, method, depart_at, arrive_at) VALUES (?,?,?,?,?,?)').run('u1', 't', 'm', 'walk', 0, 5000);
    const model = buildMapModel(db, 'u1', 1000)!;
    expect(model.currentLocationName).toBeNull();
    expect(model.inTransitToName).toBe('abrogate-mine');
    expect(model.arrivingInSeconds).toBe(4); // (5000-1000)/1000
  });
});

describe('renderMapText', () => {
  it('renders planet groups, the you-marker, and status', () => {
    const db = world();
    const text = renderMapText(buildMapModel(db, 'u1', 1000)!);
    expect(text).toContain('ABROGATE');
    expect(text).toContain('KEPLER');
    expect(text).toContain('(you)');
    expect(text).toMatch(/Loxen/);
  });
});

describe('splitForDiscord', () => {
  it('keeps short text whole', () => {
    expect(splitForDiscord('a\nb')).toEqual(['a\nb']);
  });

  it('breaks between lines so every piece fits, losing nothing', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `line ${i} ${'x'.repeat(90)}`);
    const parts = splitForDiscord(lines.join('\n'), 500);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 500)).toBe(true);
    expect(parts.join('\n')).toBe(lines.join('\n'));
  });

  it('cuts a single over-long line', () => {
    const parts = splitForDiscord('y'.repeat(1200), 500);
    expect(parts.map((p) => p.length)).toEqual([500, 500, 200]);
  });
});
