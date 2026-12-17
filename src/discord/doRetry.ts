/**
 * Try again after the per-player `/do` wait (2026-12-17). When the gate's only
 * objection is the wait, the reply gets a **Try again** button that sends the
 * same text through the whole gate again. It can be pressed at once: an early
 * press waits out the rest (at most 15 s) and then sends. One press, one
 * attempt; nothing repeats on its own.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, type ChatInputCommandInteraction } from 'discord.js';
import type { DoOutcome } from './doFlow.js';

export const DO_RETRY_ID = 'do:retry';
/** How long the button stays: short enough that a retried run's questions finish well inside the command's 15-minute token. */
export const DO_RETRY_WINDOW_MS = 2 * 60_000;
/** How many times in a row the button is offered for one `/do`. */
export const DO_RETRY_ROUNDS = 3;
/** Sent this long after the wait ends, so the gate's clock is surely past it. */
const MARGIN_MS = 250;

export interface RetryClock { now: () => number; sleep: (ms: number) => Promise<void> }

const realClock: RetryClock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

const retryRow = () => new ActionRowBuilder<ButtonBuilder>().addComponents(
  new ButtonBuilder().setCustomId(DO_RETRY_ID).setLabel('Try again').setStyle(ButtonStyle.Primary),
);

/** Runs `attempt` (one whole `/do`) and shows its reply, offering Try again when only the wait stopped it. */
export async function runDoWithRetry(
  interaction: ChatInputCommandInteraction,
  text: string,
  attempt: () => Promise<DoOutcome>,
  clock: RetryClock = realClock,
): Promise<void> {
  const quoted = `> ${text}`;
  for (let round = 0; ; round++) {
    const outcome = await attempt();
    if (outcome.retryAt === undefined || round >= DO_RETRY_ROUNDS) {
      await interaction.editReply({ content: outcome.reply, components: [] });
      return;
    }
    const message = await interaction.editReply({
      content: `${outcome.reply} **Try again** sends it as soon as you can:\n${quoted}`,
      components: [retryRow()],
    });
    const press = await message.awaitMessageComponent({
      componentType: ComponentType.Button,
      filter: (i) => i.user.id === interaction.user.id && i.customId === DO_RETRY_ID,
      time: DO_RETRY_WINDOW_MS,
    }).catch(() => null);
    if (!press) {
      await interaction.editReply({ content: `Not sent. Use \`/do\` again when you're ready.\n${quoted}`, components: [] }).catch(() => {});
      return;
    }
    const wait = outcome.retryAt + MARGIN_MS - clock.now();
    await press.update({ content: wait > 0 ? `Trying again in ${Math.ceil(wait / 1000)}s…` : 'Trying again…', components: [] }).catch(() => {});
    if (wait > 0) await clock.sleep(wait);
  }
}
