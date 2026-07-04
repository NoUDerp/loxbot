import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { upsertLocation, retireLocation } from '../db/repositories/locations.js';
import { createPlayer, getPlayer } from '../db/repositories/players.js';
import { addPrisonCell, setPrisonPlanet, setSpawnLocationId } from '../db/repositories/config.js';
import { setRouteState, upsertEdge } from '../db/repositories/routes.js';
import { canBoardTransit, isImprisoned, reachableForPlayer, releasePlayer, startingPlacement } from './prison.js';

function world() {
  const db = new Database(':memory:');
  applySchema(db);
  // prison planet 'penal' with two cells + a yard; free planet 'free' with one place; an open route off-planet
  upsertLocation(db, { id: 'cellA', planet: 'penal', place: 'cell-a', name: 'penal-cell_a', now: 1 });
  upsertLocation(db, { id: 'cellB', planet: 'penal', place: 'cell-b', name: 'penal-cell_b', now: 1 });
  upsertLocation(db, { id: 'yard', planet: 'penal', place: 'yard', name: 'penal-yard', now: 1 });
  upsertLocation(db, { id: 'town', planet: 'free', place: 'town', name: 'free-town', now: 1 });
  // explicit open edges from yard to its cells (no same-planet auto-adjacency)
  upsertEdge(db, 'yard', 'cellA', { methods: 'walk' });
  upsertEdge(db, 'yard', 'cellB', { methods: 'walk' });
  setRouteState(db, 'yard', 'town', 'open'); // off-planet escape route
  setPrisonPlanet(db, 'penal');
  addPrisonCell(db, 'cellA');
  addPrisonCell(db, 'cellB');
  return db;
}

describe('startingPlacement', () => {
  it('picks a random prison cell and imprisons when a prison is configured', () => {
    const db = world();
    expect(startingPlacement(db, () => 0)).toEqual({ locationId: 'cellA', imprisoned: true });
    expect(startingPlacement(db, () => 0.99)).toEqual({ locationId: 'cellB', imprisoned: true });
  });
  it('falls back to the free spawn (not imprisoned) when no prison is configured', () => {
    const db = new Database(':memory:');
    applySchema(db);
    upsertLocation(db, { id: 'spawn', planet: 'free', place: 'plaza', name: 'free-plaza', now: 1 });
    setSpawnLocationId(db, 'spawn');
    expect(startingPlacement(db, () => 0)).toEqual({ locationId: 'spawn', imprisoned: false });
  });
  it('returns null when nothing is configured', () => {
    const db = new Database(':memory:');
    applySchema(db);
    expect(startingPlacement(db, () => 0)).toBeNull();
  });
  it('skips retired cells and falls back when no active cell remains', () => {
    const db = new Database(':memory:');
    applySchema(db);
    upsertLocation(db, { id: 'cell', planet: 'penal', place: 'cell', name: 'penal-cell', now: 1 });
    upsertLocation(db, { id: 'spawn', planet: 'free', place: 'plaza', name: 'free-plaza', now: 1 });
    setPrisonPlanet(db, 'penal');
    addPrisonCell(db, 'cell');
    retireLocation(db, 'cell'); // the only cell is now retired
    setSpawnLocationId(db, 'spawn');
    expect(startingPlacement(db, () => 0)).toEqual({ locationId: 'spawn', imprisoned: false });
  });
});

describe('containment', () => {
  it('imprisoned players reach only prison-planet locations', () => {
    const db = world();
    createPlayer(db, { userId: 'u1', characterName: 'P', species: 's', locationId: 'yard', now: 1, imprisoned: true });
    // yard neighbors: cellA, cellB (explicit edges) + town (open route, off-planet)
    expect(reachableForPlayer(db, 'u1').map((l) => l.id).sort()).toEqual(['cellA', 'cellB']);
    expect(isImprisoned(db, 'u1')).toBe(true);
    expect(canBoardTransit(db, 'u1')).toBe(false);
  });
  it('released players reach everything (incl. off-planet) and can board', () => {
    const db = world();
    createPlayer(db, { userId: 'u1', characterName: 'P', species: 's', locationId: 'yard', now: 1, imprisoned: true });
    releasePlayer(db, 'u1');
    expect(getPlayer(db, 'u1')).toMatchObject({ imprisoned: 0, charge: null });
    expect(reachableForPlayer(db, 'u1').map((l) => l.id).sort()).toEqual(['cellA', 'cellB', 'town']);
    expect(canBoardTransit(db, 'u1')).toBe(true);
  });
});
