import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applySchema } from '../db/schema.js';
import { createPlayer, setCharacterProfile } from '../db/repositories/players.js';
import type { AiClients, Completer } from '../ai/llmClient.js';
import { setNarrationEnabled } from '../ai/narration.js';
import { profileStatus } from '../ai/profile.js';
import { isAiPaused, recordFlag } from '../ai/safety/strikes.js';
import { checkProfileAfterSave, narratorNote } from './profileCheck.js';

function freshDb() {
  const db = new Database(':memory:');
  applySchema(db);
  createPlayer(db, { userId: 'u1', characterName: 'Kael', species: 'Vrenn', locationId: 'L', now: 0 });
  setCharacterProfile(db, 'u1', { bio: 'Tall.' });
  return db;
}

const clients = (verdict: string | null): (() => Promise<AiClients>) => async () => ({
  narrator: (async () => null) as Completer,
  safety: [{ name: 'j', complete: (async () => verdict) as Completer }],
});

describe('checkProfileAfterSave', () => {
  it('screens the bio at once and returns the refreshed note', async () => {
    const db = freshDb();
    expect(await checkProfileAfterSave(db, 'u1', clients('SAFE'))).toMatch(/draws on your profile/);
    expect(profileStatus(db, 'u1').state).toBe('approved');
  });

  it('says nothing and screens nothing when the narrator is off here, paused, or has no AI', async () => {
    const db = freshDb();
    expect(await checkProfileAfterSave(db, 'u1', async () => null)).toBeNull();
    for (let i = 0; i < 20 && !isAiPaused(db, Date.now()); i++) recordFlag(db, Date.now());
    expect(await checkProfileAfterSave(db, 'u1', clients('SAFE'))).toBeNull();
    setNarrationEnabled(db, false);
    expect(await checkProfileAfterSave(db, 'u1', clients('SAFE'))).toBeNull();
    expect(await narratorNote(db, 'u1', clients('SAFE'))).toBeNull();
    expect(profileStatus(db, 'u1').state).toBe('unchecked');
  });

  it('an outage leaves the bio waiting', async () => {
    expect(await checkProfileAfterSave(freshDb(), 'u1', clients(null))).toMatch(/waiting for a safety check/);
  });
});
