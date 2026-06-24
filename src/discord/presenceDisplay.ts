import { type Client, type GuildChannel } from 'discord.js';
import { getPresence, upsertPresence } from '../db/repositories/presence.js';
import { listActivePlayersAt } from '../db/repositories/players.js';
import { listActiveLocations } from '../db/repositories/locations.js';
import { formatRoster } from '../world/presence.js';
import type { Db } from '../types.js';

function sendable(channel: unknown): GuildChannel | null {
  const c = channel as GuildChannel | null;
  return c && 'isSendable' in c && (c as unknown as { isSendable(): boolean }).isSendable() ? c : null;
}

/**
 * Keep a location's pinned "who is here" roster current. Edits the message only
 * when the roster actually changed (no needless API calls), creating + pinning
 * it on first use. Empty locations that never had a roster get no message.
 */
export async function refreshPresence(client: Client, db: Db, locationId: string): Promise<void> {
  const players = listActivePlayersAt(db, locationId);
  const roster = formatRoster(players.map((p) => p.character_name));
  const stored = getPresence(db, locationId);
  if (stored?.roster === roster) return; // unchanged

  // Empty and no message yet: just record the state, don't post into the channel.
  if (players.length === 0 && !stored?.message_id) {
    upsertPresence(db, locationId, null, roster);
    return;
  }

  const channel = sendable(await client.channels.fetch(locationId).catch(() => null));
  if (!channel) return;
  const ch = channel as unknown as {
    messages: { fetch(id: string): Promise<{ edit(c: string): Promise<unknown> }> };
    send(c: string): Promise<{ id: string; pin(): Promise<unknown> }>;
  };

  if (stored?.message_id) {
    const msg = await ch.messages.fetch(stored.message_id).catch(() => null);
    if (msg) {
      await msg.edit(roster).catch(() => {});
      upsertPresence(db, locationId, stored.message_id, roster);
      return;
    }
  }

  const sent = await ch.send(roster).catch(() => null);
  if (sent) {
    await sent.pin().catch(() => {});
    upsertPresence(db, locationId, sent.id, roster);
  }
}

/** Refresh every active location's roster (cheap: only edits on change). */
export async function tickPresence(client: Client, db: Db): Promise<void> {
  for (const loc of listActiveLocations(db)) {
    try {
      await refreshPresence(client, db, loc.id);
    } catch (error) {
      console.error(`presence refresh failed for ${loc.id}:`, error);
    }
  }
}
