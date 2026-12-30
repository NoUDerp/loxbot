/**
 * What happens after the game's law functions succeed — the wanted role, the
 * public line, the mod feed, the view swap — shared by the slash commands
 * (/steal, /accuse, /apprehend) and `/do`, so both paths do the same.
 * Discord is reached through small sinks, so this runs in tests.
 */
import { plainName } from '../lib/plainName.js';
import { summarize } from '../lib/changeSummary.js';
import type { Client, Guild } from 'discord.js';
import type { DoHooks } from '../ai/do/execute.js';
import { getPlayer } from '../db/repositories/players.js';
import type { Db, MovementDeps } from '../types.js';
import { canEmbed, feedWhere, feedWho, postModFeed, sendNarration } from './aiIdentity.js';
import { runReactionPrompt, type PromptMessage } from './reactionPrompt.js';
import { roomHooks } from './roomFlow.js';
import { setMemberWantedRole } from './wantedRole.js';

/**
 * A law line as a card (2026-12-28): the line, its icon line, and whom to ping (those the old line @mentioned). A
 * status ("now wanted") is only in the icon line, never the line, which story memory keeps: a status changes (a
 * fine paid, it expires) and the memory wouldn't (review).
 */
export interface LawCard {
  text: string;
  summary: string;
  pings: string[];
}

export interface LawSinks {
  setWantedRole(userId: string, wanted: boolean): Promise<void>;
  /** Post a card in a channel; only its `pings` are pinged. */
  post(channelId: string, card: LawCard): Promise<void>;
  modFeed(text: string): Promise<void>;
}

const nameOf = (db: Db, userId: string) => getPlayer(db, userId)?.character_name ?? 'Someone';

async function sendable(client: Client, channelId: string) {
  const channel = await client.channels.fetch(channelId).catch(() => null);
  return channel && 'isSendable' in channel && channel.isSendable() ? channel : null;
}

export function discordLawSinks(client: Client, guild: Guild | null, db: Db): LawSinks {
  return {
    setWantedRole: async (userId, wanted) => { if (guild) await setMemberWantedRole(guild, db, userId, wanted); },
    post: async (channelId, card) => {
      const channel = await sendable(client, channelId);
      if (channel) await sendNarration(channel, db, card.text, { summary: card.summary, ping: card.pings });
    },
    modFeed: (text) => postModFeed(client, db, text),
  };
}

export async function afterCaughtStealing(db: Db, s: LawSinks, thiefId: string, victimId: string, locationId: string): Promise<void> {
  await s.setWantedRole(thiefId, true);
  const thief = nameOf(db, thiefId);
  const victim = nameOf(db, victimId);
  await s.post(locationId, { text: `*${plainName(thief)} is caught trying to rob ${plainName(victim)}!*`, summary: summarize.caughtStealing(thief, victim), pings: [thiefId, victimId] });
  await s.modFeed(`⚠️ Theft: ${feedWho(db, thiefId)} caught robbing ${feedWho(db, victimId)}${feedWhere(locationId)}.`);
}

/** `post` defaults to the location channel; /accuse passes its own follow-up. */
export async function afterAccuse(
  db: Db, s: LawSinks, accuserId: string, targetId: string, locationId: string | null | undefined,
  post: (card: LawCard) => Promise<unknown> = (card) => (locationId ? s.post(locationId, card) : Promise.resolve()),
): Promise<void> {
  await s.setWantedRole(targetId, true);
  const accuser = nameOf(db, accuserId);
  const target = nameOf(db, targetId);
  await post({ text: `*${plainName(accuser)} accuses ${plainName(target)}.*`, summary: summarize.accuse(accuser, target), pings: [accuserId, targetId] });
  await s.modFeed(`📣 Report: ${feedWho(db, accuserId)} accuses ${feedWho(db, targetId)}${feedWhere(locationId)} — now wanted.`);
}

export async function afterApprehend(
  db: Db, s: LawSinks, movement: MovementDeps, apprehenderId: string, targetId: string,
  res: { fromLocationId: string; respawnLocationId: string },
): Promise<void> {
  await movement.revokeView(targetId, res.fromLocationId);
  await movement.grantView(targetId, res.respawnLocationId);
  await s.setWantedRole(targetId, false);
  const name = getPlayer(db, targetId)?.character_name ?? 'character';
  const by = nameOf(db, apprehenderId);
  await s.post(res.fromLocationId, {
    text: `*${plainName(by)} apprehends the wanted ${plainName(name)}. Their corpse remains where they fell.*`,
    summary: summarize.apprehend(by, name),
    pings: [apprehenderId],
  });
  await movement.refreshPresence?.(res.fromLocationId);
  await movement.refreshPresence?.(res.respawnLocationId);
  await s.modFeed(`⚖️ Apprehend: ${feedWho(db, apprehenderId)} took down ${feedWho(db, targetId)}${feedWhere(res.fromLocationId)}.`);
}

/** A fine paid (/payfine and `/do`, 2026-12-18): the wanted role off, and the mod feed. */
export async function afterPayFine(db: Db, s: LawSinks, userId: string, res: { paidVictim?: number; paidSink?: number }): Promise<void> {
  await s.setWantedRole(userId, false);
  await s.modFeed(`💰 Fine paid: ${feedWho(db, userId)} — ${res.paidVictim ?? 0} restitution, ${res.paidSink ?? 0} to the state.`);
}

/** `/do`'s hooks: the same after-effects, and a trade question in the location channel (as /trade asks). */
export function doHooks(client: Client, guild: Guild | null, db: Db, movement: MovementDeps, sinks = discordLawSinks(client, guild, db)): DoHooks {
  return {
    caughtStealing: (thief, victim, loc) => afterCaughtStealing(db, sinks, thief, victim, loc),
    // Announced where the two are (review, 2026-12-20): the room's thread in a room; the mod feed still names the place.
    accused: (accuser, target, loc, channel) => afterAccuse(db, sinks, accuser, target, loc, (card) => sinks.post(channel, card)),
    apprehended: (by, target, res) => afterApprehend(db, sinks, movement, by, target, res),
    paidFine: (userId, res) => afterPayFine(db, sinks, userId, res),
    room: roomHooks(client, db),
    askOther: async (userId, locationId, question, timeoutMs, signal) => {
      const channel = await sendable(client, locationId);
      if (!channel) return 'unavailable';
      const out = await runReactionPrompt(async (payload) => (await channel.send(payload)) as unknown as PromptMessage, userId, question, null, timeoutMs, signal, canEmbed(channel));
      // Withdrawn by a newer /do (2026-12-21): the question is deleted, as when the offer expires.
      if (out.status === 'cancelled') return 'timeout';
      return out.status === 'answered' ? (out.index === 0 ? 'yes' : 'no') : out.status;
    },
  };
}
