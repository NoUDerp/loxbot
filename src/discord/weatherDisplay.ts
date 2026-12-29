import { type Client, EmbedBuilder, type GuildChannel } from 'discord.js';
import { getConfig } from '../db/repositories/config.js';
import { getLocationWeather, setPinnedMessageId } from '../db/repositories/locationWeather.js';
import { listActivePlayersAt } from '../db/repositories/players.js';
import { getCondition } from '../db/repositories/weatherConditions.js';
import type { Db } from '../types.js';
import { aiFooter, sendNarration } from './aiIdentity.js';
import { postNarrated } from './narratedLine.js';
import { summarize } from '../lib/changeSummary.js';
import { namesShown, plainName } from '../lib/plainName.js';

const DEFAULT_TTL_SECONDS = 600;
const deletionTimers = new Map<string, NodeJS.Timeout>();

function sendable(channel: unknown): GuildChannel | null {
  const c = channel as GuildChannel | null;
  return c && 'isSendable' in c && (c as unknown as { isSendable(): boolean }).isSendable() ? c : null;
}

function buildEmbed(db: Db, locationId: string, conditionName: string): EmbedBuilder {
  const cond = getCondition(db, conditionName);
  const emoji = cond?.emoji ? `${cond.emoji} ` : '';
  const mult = cond?.travel_multiplier ?? 1;
  const effect = cond?.blocks_travel ? 'Travel blocked' : mult !== 1 ? `Travel ×${mult}` : 'Travel normal';
  return new EmbedBuilder()
    .setTitle(`${emoji}${conditionName}`)
    .setDescription(cond?.description || 'Current conditions.')
    .addFields({ name: 'Effect', value: effect, inline: true })
    .setColor(0x6699cc)
    .setFooter(aiFooter(db));
}

/** Create or edit the location's pinned weather embed. */
export async function updatePinned(client: Client, db: Db, locationId: string, conditionName: string): Promise<void> {
  const channel = sendable(await client.channels.fetch(locationId).catch(() => null));
  if (!channel) return;
  const embed = buildEmbed(db, locationId, conditionName);
  const weather = getLocationWeather(db, locationId);
  const existingId = weather?.pinned_message_id ?? null;
  const sendableChannel = channel as unknown as {
    messages: { fetch(id: string): Promise<{ edit(o: unknown): Promise<unknown> }> };
    send(o: unknown): Promise<{ id: string; pin(): Promise<unknown> }>;
  };
  if (existingId) {
    const msg = await sendableChannel.messages.fetch(existingId).catch(() => null);
    if (msg) {
      await msg.edit({ embeds: [embed] }).catch(() => {});
      return;
    }
  }
  const sent = await sendableChannel.send({ embeds: [embed] }).catch(() => null);
  if (sent) {
    await sent.pin().catch(() => {});
    setPinnedMessageId(db, locationId, sent.id);
  }
}

/** Post a transient announcement if players are present, auto-deleting after TTL. */
export async function announceChange(client: Client, db: Db, locationId: string, conditionName: string): Promise<void> {
  if (listActivePlayersAt(db, locationId).length === 0) return;
  const channel = sendable(await client.channels.fetch(locationId).catch(() => null));
  if (!channel) return;
  const cond = getCondition(db, conditionName);
  // A GM's emoji is free text: escaped, so a * can't turn the rest of the line into italics (2026-12-28).
  const emoji = cond?.emoji?.trim() ? ` ${plainName(cond.emoji.trim())}` : '';
  const ttl = Number(getConfig(db, 'weather_announcement_ttl_seconds') ?? DEFAULT_TTL_SECONDS);
  // A GM's condition name is free text too: escaped here, and inside a narrator's line that keeps it (2026-12-29).
  const canonical = `The weather shifts to **${plainName(conditionName)}**${emoji}.`;
  await postNarrated(db, locationId, canonical, { kind: 'weather', keep: [conditionName] }, async (text) => {
    // Its icon line on top (2026-12-28).
    const shown = text === canonical ? text : namesShown(text, [conditionName]);
    const sent = await sendNarration(channel as unknown as { send(o: unknown): Promise<{ id: string; delete(): Promise<unknown> }> }, db, shown, { summary: summarize.weather(conditionName, cond?.emoji ?? null) });
    if (!sent) return;
    const prior = deletionTimers.get(locationId);
    if (prior) clearTimeout(prior);
    deletionTimers.set(locationId, setTimeout(() => {
      deletionTimers.delete(locationId);
      void sent.delete().catch(() => {});
    }, ttl * 1000));
  });
}
