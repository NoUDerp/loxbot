import { getConfig } from '../db/repositories/config.js';
import { getLocation } from '../db/repositories/locations.js';
import { getPlayer } from '../db/repositories/players.js';
import { listDiscoveries } from '../db/repositories/playerDiscoveries.js';
import { getTransit } from '../db/repositories/transits.js';
import type { Db, MapEntry, MapModel, MapPlanet } from '../types.js';
import { computeDuration, getNeighbors } from './graph.js';
import { aboardFlight } from './transit.js';
import { conditionFor, locationBlocks } from './weatherEffects.js';

const DEFAULT_THRESHOLD = 0.5;

export function buildMapModel(db: Db, userId: string, now: number): MapModel | null {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active') return null;

  const rawThreshold = Number(getConfig(db, 'map_detail_threshold') ?? DEFAULT_THRESHOLD);
  const threshold = Number.isFinite(rawThreshold) ? rawThreshold : DEFAULT_THRESHOLD;
  const current = player.current_location_id;
  const neighborIds = new Set(current ? getNeighbors(db, current).map((l) => l.id) : []);

  const byPlanet = new Map<string, MapEntry[]>();
  for (const id of listDiscoveries(db, userId)) {
    const loc = getLocation(db, id);
    if (!loc || loc.state !== 'active') continue; // skip retired/deleted

    const isCurrent = id === current;
    const cond = conditionFor(db, id);
    const detail: 'clear' | 'murky' =
      isCurrent || !cond || cond.discovery_modifier >= threshold ? 'clear' : 'murky';
    const weather = detail === 'clear' && cond ? { name: cond.name, emoji: cond.emoji } : null;

    let travel: MapEntry['travel'] = null;
    if (current && neighborIds.has(id)) {
      travel =
        locationBlocks(db, current) || locationBlocks(db, id)
          ? 'blocked'
          : computeDuration(db, current, id);
    }

    const entry: MapEntry = { id, place: loc.place, name: loc.name, isCurrent, detail, weather, travel };
    const list = byPlanet.get(loc.planet) ?? [];
    list.push(entry);
    byPlanet.set(loc.planet, list);
  }

  const planets: MapPlanet[] = [...byPlanet.entries()]
    .map(([planet, entries]) => ({ planet, entries: entries.sort((a, b) => a.place.localeCompare(b.place)) }))
    .sort((a, b) => a.planet.localeCompare(b.planet));

  const transit = getTransit(db, userId);
  const transitTo = transit ? getLocation(db, transit.to_id) : undefined;
  const aboard = aboardFlight(db, userId);

  return {
    characterName: player.character_name,
    species: player.species,
    currentLocationName: current ? (getLocation(db, current)?.name ?? null) : null,
    inTransitToName: aboard ? (getLocation(db, aboard.route.dest_location_id)?.name ?? null) : (transitTo?.name ?? null),
    arrivingInSeconds: aboard ? Math.max(0, Math.round((aboard.flight.arrive_at - now) / 1000))
                               : (transit ? Math.max(0, Math.round((transit.arrive_at - now) / 1000)) : null),
    planets,
  };
}

function renderEntry(e: MapEntry): string {
  const marker = e.isCurrent ? '📍' : e.travel != null ? '•' : ' ';
  const parts: string[] = [`${marker} ${e.place}${e.isCurrent ? ' (you)' : ''}`];
  if (e.travel === 'blocked') parts.push('blocked by weather');
  else if (typeof e.travel === 'number') parts.push(e.travel === 0 ? 'instant' : `${e.travel}s`);
  if (e.detail === 'murky') parts.push('conditions unknown');
  else if (e.weather) parts.push(`${e.weather.emoji} ${e.weather.name}`.trim());
  return parts.join(' — ');
}

/**
 * Split text into pieces that fit one Discord message, breaking between lines
 * (a single over-long line is cut hard).
 */
export function splitForDiscord(text: string, max = 2000): string[] {
  const parts: string[] = [];
  let current = '';
  for (let line of text.split('\n')) {
    while (line.length > max) {
      if (current) { parts.push(current); current = ''; }
      parts.push(line.slice(0, max));
      line = line.slice(max);
    }
    if (current && current.length + 1 + line.length > max) { parts.push(current); current = line; }
    else current = current ? `${current}\n${line}` : line;
  }
  if (current) parts.push(current);
  return parts.length ? parts : [''];
}

export function renderMapText(model: MapModel): string {
  const lines: string[] = [`🗺️ ${model.characterName}'s Map (${model.species})`, ''];
  for (const planet of model.planets) {
    lines.push(`— ${planet.planet.toUpperCase()} —`);
    for (const entry of planet.entries) lines.push(renderEntry(entry));
    lines.push('');
  }
  if (model.inTransitToName) {
    lines.push(`In transit to ${model.inTransitToName} (~${model.arrivingInSeconds}s)`);
  } else {
    lines.push(`At: ${model.currentLocationName ?? 'nowhere'}`);
  }
  return lines.join('\n');
}
