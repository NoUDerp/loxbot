import type { MessageReaction, PartialMessageReaction, PartialUser, User } from 'discord.js';
import { getDb } from '../db/connection.js';
import { AUDIT_RETENTION_MS, findPostedInMessage, recordAudit } from '../db/repositories/aiAudit.js';
import { findCharacterPost } from '../db/repositories/characterPosts.js';
import { isOwnWebhookPost } from './characterPostFlow.js';
import { HOUR_MS, RollingQuota } from '../ai/throttle.js';
import { feedWhere, feedWho, postModFeed } from './aiIdentity.js';
import { forgetReportedLine, unfoldChannel } from '../db/repositories/sceneLines.js';
import { clearStoryNotes } from '../db/repositories/storyNotes.js';

/**
 * Reporting a bot message (Discord Developer Policy: apps must give users a
 * way to report problems, and developers must review reports). Reacting 🚩 to
 * any message the bot wrote sends a line to the server's mod-feed — who
 * reported, a link, and whether the text was AI-written — and records it in
 * the AI audit trail. The 🚩 is then removed so the report stays discreet.
 * The mod-feed line links to the message instead of quoting it. A character
 * post (a player's message the bot reposted under their character) is
 * reported as that player's, never the webhook's.
 */

export const REPORT_EMOJI = '🚩';
const REPORTS_PER_HOUR = 5;

const quota = new RollingQuota(HOUR_MS);
const seen = new Set<string>();

export async function handleReportReaction(
  reaction: MessageReaction | PartialMessageReaction,
  user: User | PartialUser,
  now: number = Date.now(),
): Promise<void> {
  if (user.bot || user.id === reaction.client.user?.id) return;
  if (reaction.emoji.name?.replace(/\uFE0F/g, '') !== REPORT_EMOJI) return;
  try {
    if (reaction.partial) await reaction.fetch();
    if (reaction.message.partial) await reaction.message.fetch();
  } catch {
    return;
  }
  const message = reaction.message;
  const guildId = message.guildId;
  if (!guildId) return;
  const characterPost = message.webhookId ? findCharacterPost(getDb(guildId), message.id) : undefined;
  // Past the 180-day record a character post is still this bot's: reported with its author unknown.
  const oldPost = !characterPost && isOwnWebhookPost(message, reaction.client.application?.id);
  if (message.author?.id !== reaction.client.user?.id && !characterPost && !oldPost) return;
  await reaction.users.remove(user.id).catch(() => {});

  const db = getDb(guildId);
  // A reported line stops shaping the narrator's next lines here at once (the scene so far, 2026-12-19) —
  // before the hourly limit, which only keeps the mod-feed from being flooded (review). One already folded into the
  // place's story notes clears them and its world line (story memory, 2026-12-27): the next fold starts afresh.
  const gone = forgetReportedLine(db, message.id);
  if (gone?.folded) {
    clearStoryNotes(db, gone.channelId);
    unfoldChannel(db, gone.channelId); // the next fold builds from the lines left (spec §2)
  }

  const key = `${message.id}:${user.id}`;
  if (seen.has(key) || !quota.tryTake(user.id, REPORTS_PER_HOUR, now)) return;
  seen.add(key);
  if (characterPost || oldPost) {
    recordAudit(db, {
      at: now, kind: 'report', userId: user.id, locationId: message.channelId, outcome: 'reported', messageId: message.id,
      verdict: { characterPost: true, author: characterPost?.userId ?? null },
    });
    const by = characterPost ? `by ${feedWho(db, characterPost.userId)}` : '(over 180 days old: its author is no longer kept)';
    await postModFeed(reaction.client, db, `🚩 ${feedWho(db, user.id)} reported a **character post** ${by}${feedWhere(message.channelId)}: ${message.url}`);
    return;
  }
  // Narration is posted as a card (2026-12-17): its line is in the embed, not the content.
  const text = [message.content ?? '', ...(message.embeds ?? []).flatMap((e) => [e.description ?? '', e.footer?.text ?? ''])].join('\n');
  const ai = findPostedInMessage(db, text, now - AUDIT_RETENTION_MS);
  recordAudit(db, {
    at: now, kind: 'report', userId: user.id, locationId: message.channelId, outcome: 'reported', messageId: message.id,
    verdict: { aiWritten: !!ai, auditId: ai?.id ?? null },
  });
  await postModFeed(
    reaction.client,
    db,
    `🚩 ${feedWho(db, user.id)} reported ${ai ? 'an **AI-written** message' : 'a bot message'}${feedWhere(message.channelId)}: ${message.url}`,
  );
}
