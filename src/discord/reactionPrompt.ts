import { canEmbed, NARRATION_COLOR } from './aiIdentity.js';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  StringSelectMenuBuilder,
  type ChatInputCommandInteraction,
  type MessageActionRowComponentBuilder,
} from 'discord.js';

/**
 * Questions answered with one click on a reaction.
 *
 * The bot posts the question in the channel, addressed to one user, and reacts
 * to its own message with the possible answers: 👍/👎 for yes/no, 1️⃣…🔟 for a
 * list. The first valid reaction from that user is the answer, and the question
 * is then deleted. Everyone else's reactions are ignored.
 *
 * Discord doesn't allow reactions on private ("only you can see this")
 * messages, so a reaction question is always visible to the channel until it is
 * answered. A question that must stay secret asks with `private: true`, which
 * uses a dropdown or buttons on the private reply instead; the same transport is
 * the fallback when the bot can't post or react in the channel.
 */

export const YES = '👍';
export const NO = '👎';
export const NUMBERS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
export const PREV = '◀️';
export const NEXT = '▶️';
export const PAGE_SIZE = NUMBERS.length;
export const DEFAULT_TIMEOUT_MS = 60_000;

export interface Choice<T> {
  label: string;
  description?: string;
  value: T;
}

/**
 * Emoji as Discord reports them vary: the variation selector may be missing
 * ("1⃣" for "1️⃣") and 👍 may carry a skin tone. Strip both before comparing.
 */
export function normalizeEmoji(name: string | null | undefined): string {
  return (name ?? '').replace(/\uFE0F|\u{1F3FB}|\u{1F3FC}|\u{1F3FD}|\u{1F3FE}|\u{1F3FF}/gu, '');
}

const same = (a: string | null | undefined, b: string) => normalizeEmoji(a) === normalizeEmoji(b);

export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

/** The reactions the bot seeds: one number per row of the fullest page, plus page turners. */
export function choiceEmojis(total: number): string[] {
  const numbers = NUMBERS.slice(0, Math.min(total, PAGE_SIZE));
  return pageCount(total) > 1 ? [...numbers, PREV, NEXT] : numbers;
}

/** What a reaction means on a given page of a numbered list. */
export function readChoiceReaction(
  emoji: string | null | undefined,
  page: number,
  total: number,
): { kind: 'pick'; index: number } | { kind: 'page'; page: number } | null {
  const pages = pageCount(total);
  if (pages > 1 && same(emoji, NEXT)) return { kind: 'page', page: (page + 1) % pages };
  if (pages > 1 && same(emoji, PREV)) return { kind: 'page', page: (page + pages - 1) % pages };
  const n = NUMBERS.findIndex((e) => same(emoji, e));
  if (n < 0) return null;
  const index = page * PAGE_SIZE + n;
  return index < total ? { kind: 'pick', index } : null;
}

/** 0 for 👍, 1 for 👎, else null. */
export function readYesNoReaction(emoji: string | null | undefined): 0 | 1 | null {
  if (same(emoji, YES)) return 0;
  if (same(emoji, NO)) return 1;
  return null;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

type Shown = { label: string; description?: string };

/** One page of the numbered options, and the page line when there is more than one page. */
function choicePage(choices: Shown[], page: number): { rows: string[]; foot: string | null } {
  const rows = choices.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((c, i) => {
    const description = c.description ? ` — ${clip(c.description, 80)}` : '';
    return `${NUMBERS[i]} ${clip(c.label, 80)}${description}`;
  });
  const pages = pageCount(choices.length);
  return { rows, foot: pages > 1 ? `Page ${page + 1} of ${pages} · ${PREV} ${NEXT} turn the page` : null };
}

/**
 * The whole question as text: who it is for, then (for a list) the numbered options of one page. Posted so where the
 * bot may not post cards (2026-12-30, the review: Discord would drop the card and leave a question with nothing to read).
 */
export function renderQuestion(userId: string, question: string, choices: Shown[] | null, page = 0): string {
  const head = `<@${userId}> ${question}`;
  if (!choices) return head;
  const { rows, foot } = choicePage(choices, page);
  return [head, ...rows, ...(foot ? [`-# ${foot}`] : [])].join('\n');
}

/**
 * A question's card (2026-12-30, the user: "question in the text, choices in the card"): one page of the numbered
 * options, the page line in italics (small text may not show in a card); for a yes/no, its two thumbs.
 */
export function renderChoiceCard(choices: Shown[] | null, page = 0): string {
  if (!choices) return `${YES} Yes · ${NO} No`;
  const { rows, foot } = choicePage(choices, page);
  return [...rows, ...(foot ? [`*${foot}*`] : [])].join('\n');
}

// --- the reaction transport, behind small interfaces so it can be tested ---

export interface PromptPayload {
  /** The asked user's mention and the question, readable with cards off; or, with no card, the whole question. */
  content: string;
  /** The choices as a card (2026-12-29, the user: "all messages should be in the placard format"); none where the bot
   *  may not post cards. */
  embeds: { color: number; description: string }[];
  /** Only the asked user is pinged; names inside option labels never ping. */
  allowedMentions: { users: string[] };
}

export interface ReactionEvents {
  on(event: 'collect' | 'remove', listener: (reaction: { emoji: { name: string | null } }, user: { id: string }) => void): unknown;
  on(event: 'end', listener: () => void): unknown;
  stop(): void;
}

export interface PromptMessage {
  react(emoji: string): Promise<unknown>;
  edit(payload: PromptPayload): Promise<unknown>;
  delete(): Promise<unknown>;
  createReactionCollector(options: { time: number; dispose: boolean }): ReactionEvents;
}

export type PromptOutcome =
  | { status: 'answered'; index: number }
  | { status: 'timeout' }
  /** Stopped by `signal` before an answer (a newer /do, 2026-12-21). */
  | { status: 'cancelled' }
  /** The bot couldn't post or react here; ask another way. */
  | { status: 'unavailable' };

/**
 * Post one question and wait for the asked user's first valid reaction.
 * `choices: null` asks yes/no (index 0 = yes, 1 = no). `signal` stops the wait as
 * `cancelled`, unless an answer came first. Never throws.
 */
export async function runReactionPrompt(
  send: (payload: PromptPayload) => Promise<PromptMessage>,
  userId: string,
  question: string,
  choices: { label: string; description?: string }[] | null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal?: AbortSignal,
  /** Whether the bot may post cards there (`canEmbed`); without, the whole question as text. */
  cards = true,
): Promise<PromptOutcome> {
  if (signal?.aborted) return { status: 'cancelled' };
  const payload = (page: number): PromptPayload => cards
    ? { content: `<@${userId}> ${question}`, embeds: [{ color: NARRATION_COLOR, description: renderChoiceCard(choices, page) }], allowedMentions: { users: [userId] } }
    : { content: renderQuestion(userId, question, choices, page), embeds: [], allowedMentions: { users: [userId] } };

  let message: PromptMessage;
  try {
    message = await send(payload(0));
  } catch {
    return { status: 'unavailable' };
  }

  let settled = false;
  let page = 0;
  const outcome = await new Promise<PromptOutcome>((resolve) => {
    const finish = (result: PromptOutcome) => {
      if (settled) return;
      settled = true;
      collector.stop();
      resolve(result);
    };

    // Listen before seeding the reactions: seeding ten takes a few seconds and
    // the user may click the first one as soon as it appears.
    const collector = message.createReactionCollector({ time: timeoutMs, dispose: true });
    const onReaction = (emoji: string | null, reactorId: string, added: boolean) => {
      if (settled || reactorId !== userId) return;
      if (!choices) {
        const answer = added ? readYesNoReaction(emoji) : null;
        if (answer !== null) finish({ status: 'answered', index: answer });
        return;
      }
      const read = readChoiceReaction(emoji, page, choices.length);
      if (!read) return;
      if (read.kind === 'pick') {
        if (added) finish({ status: 'answered', index: read.index });
        return;
      }
      // Page turners work on click and on un-click, so the bot never needs the
      // permission to remove someone else's reaction.
      page = read.page;
      void message.edit(payload(page)).catch(() => {});
    };
    collector.on('collect', (reaction, user) => onReaction(reaction.emoji.name, user.id, true));
    collector.on('remove', (reaction, user) => onReaction(reaction.emoji.name, user.id, false));
    collector.on('end', () => finish({ status: 'timeout' }));
    // Stopped while the question was being posted: a listener added now would never hear it (review).
    if (signal?.aborted) finish({ status: 'cancelled' });
    else signal?.addEventListener('abort', () => finish({ status: 'cancelled' }), { once: true });

    void (async () => {
      const emojis = choices ? choiceEmojis(choices.length) : [YES, NO];
      for (const [i, emoji] of emojis.entries()) {
        if (settled) return;
        try {
          await message.react(emoji);
        } catch {
          // Failing on the very first reaction means the bot may not react here.
          if (i === 0) finish({ status: 'unavailable' });
          return;
        }
      }
    })();
  });

  await message.delete().catch(() => {});
  return outcome;
}

// --- asking from a slash command ---

export interface AskOptions {
  /** Who may answer. Defaults to the user who ran the command. */
  userId?: string;
  timeoutMs?: number;
  /** Keep the question out of the channel: ask on the private reply instead. */
  private?: boolean;
  /** Stop waiting, as no answer: the question is cleared or deleted (a newer /do, 2026-12-21). */
  signal?: AbortSignal;
}

const POINTER = 'Answer the question below ⬇️';

async function askByReaction(
  interaction: ChatInputCommandInteraction,
  userId: string,
  question: string,
  choices: { label: string; description?: string }[] | null,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<PromptOutcome> {
  const channel = interaction.channel;
  if (!channel || !channel.isSendable()) return { status: 'unavailable' };
  if (userId === interaction.user.id) await interaction.editReply({ content: POINTER, components: [] }).catch(() => {});
  return runReactionPrompt(
    async (payload) => (await channel.send(payload)) as unknown as PromptMessage,
    userId,
    question,
    choices,
    timeoutMs,
    signal,
    canEmbed(channel),
  );
}

/** A dropdown holds at most 25 options; longer lists get ◀️ ▶️ page buttons. */
export const MENU_PAGE_SIZE = 25;

/** The components for one page of a question (a dropdown, or 👍/👎 buttons). */
export function questionComponents(
  question: string,
  choices: { label: string; description?: string }[] | null,
  page: number,
): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  if (!choices) {
    return [new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder().setCustomId('ask:0').setEmoji(YES).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('ask:1').setEmoji(NO).setStyle(ButtonStyle.Danger),
    )];
  }
  const pages = Math.max(1, Math.ceil(choices.length / MENU_PAGE_SIZE));
  const start = page * MENU_PAGE_SIZE;
  const rows = [new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('ask:choice')
      .setPlaceholder(clip(pages > 1 ? `${question} (page ${page + 1} of ${pages})` : question, 150))
      .addOptions(
        choices.slice(start, start + MENU_PAGE_SIZE).map((c, i) => ({
          label: clip(c.label, 100),
          ...(c.description ? { description: clip(c.description, 100) } : {}),
          value: String(start + i),
        })),
      ),
  )];
  if (pages > 1) {
    rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new ButtonBuilder().setCustomId('ask:prev').setEmoji(PREV).setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
      new ButtonBuilder().setCustomId('ask:next').setEmoji(NEXT).setStyle(ButtonStyle.Secondary).setDisabled(page === pages - 1),
    ));
  }
  return rows;
}

/**
 * The same question as message components. The asker gets it on their private
 * reply; anyone else gets a public message, deleted once answered.
 */
async function askByComponents(
  interaction: ChatInputCommandInteraction,
  userId: string,
  question: string,
  choices: { label: string; description?: string }[] | null,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<number | null> {
  let page = 0;
  const own = userId === interaction.user.id;
  const message = own
    ? await interaction.editReply({ content: question, components: questionComponents(question, choices, page) })
    : await interaction.followUp({
      content: `<@${userId}> ${question}`,
      components: questionComponents(question, choices, page),
      allowedMentions: { users: [userId] },
    });
  const done = async () => {
    if (own) await interaction.editReply({ content: '…', components: [] }).catch(() => {});
    else await message.delete().catch(() => {});
  };
  const deadline = Date.now() + timeoutMs;
  // Told to stop: the wait ends as no answer. The await left behind times out with no effect: the reply's
  // components are gone and nothing awaits it (2026-12-21).
  // Stopped while the question was being posted: a listener added now would never hear it (review).
  const stopped = signal && new Promise<null>((resolve) => {
    if (signal.aborted) resolve(null);
    else signal.addEventListener('abort', () => resolve(null), { once: true });
  });
  for (;;) {
    const waiting = message
      // Only this question's own components: another button on the reply (e.g. /do's Try again) isn't an answer (review).
      .awaitMessageComponent({ time: Math.max(1, deadline - Date.now()), filter: (i) => i.user.id === userId && i.customId.startsWith('ask:') })
      .catch(() => null);
    const picked = await (stopped ? Promise.race([waiting, stopped]) : waiting);
    if (!picked) {
      await done();
      return null;
    }
    if (picked.customId === 'ask:prev' || picked.customId === 'ask:next') {
      page += picked.customId === 'ask:next' ? 1 : -1;
      await picked.update({ components: questionComponents(question, choices, page) }).catch(() => {});
      continue;
    }
    await picked.deferUpdate().catch(() => {});
    await done();
    if (picked.componentType === ComponentType.StringSelect) return Number(picked.values[0]);
    return picked.customId === 'ask:0' ? 0 : 1;
  }
}

async function ask(
  interaction: ChatInputCommandInteraction,
  question: string,
  choices: { label: string; description?: string }[] | null,
  options: AskOptions,
): Promise<number | null> {
  const userId = options.userId ?? interaction.user.id;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (options.signal?.aborted) return null;
  if (!options.private) {
    const outcome = await askByReaction(interaction, userId, question, choices, timeoutMs, options.signal);
    if (outcome.status === 'answered') return outcome.index;
    if (outcome.status === 'timeout' || outcome.status === 'cancelled') return null;
  }
  return askByComponents(interaction, userId, question, choices, timeoutMs, options.signal);
}

/** Ask a yes/no question. `true`/`false`, or `null` if nobody answered in time. */
export async function askYesNo(
  interaction: ChatInputCommandInteraction,
  question: string,
  options: AskOptions = {},
): Promise<boolean | null> {
  const index = await ask(interaction, question, null, options);
  return index === null ? null : index === 0;
}

/** Ask the user to pick one of a list. The chosen value, or `null` if nobody answered in time. */
export async function askChoice<T>(
  interaction: ChatInputCommandInteraction,
  question: string,
  choices: Choice<T>[],
  options: AskOptions = {},
): Promise<T | null> {
  if (choices.length === 0) return null;
  const index = await ask(interaction, question, choices, options);
  return index === null ? null : choices[index]?.value ?? null;
}
