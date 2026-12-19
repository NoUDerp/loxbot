/**
 * Try again after the per-player `/do` wait (2026-12-17). When the gate's only
 * objection is the wait (or the player's last `/do` still running), the reply
 * gets a **Try again** button that sends the same text through the whole gate
 * again. It can be pressed at once: an early press waits out the rest (at most
 * 15 s) and then sends. One press, one attempt; nothing repeats on its own.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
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

/**
 * Runs `attempt` (one whole `/do`) and shows its reply, offering Try again when
 * only the wait stopped it. Returns the outcome shown, or null when none ran
 * to the end (the wait, unanswered or repeated past the limit).
 */
export async function runDoWithRetry(
  interaction: ChatInputCommandInteraction,
  text: string,
  attempt: () => Promise<DoOutcome>,
  clock: RetryClock = realClock,
): Promise<DoOutcome | null> {
  const quoted = `> ${text}`;
  for (let round = 0; ; round++) {
    let outcome: DoOutcome;
    try {
      outcome = await attempt();
    } catch (error) {
      if (round === 0) throw error; // the command handler reports it, as before
      // After a press the reply has been edited, so the handler would add a second message instead (review).
      console.error('/do: a retried attempt failed', error);
      await interaction.editReply({ content: 'Something went wrong running that command.', components: [] }).catch(() => {});
      return null;
    }
    if (outcome.retryAt === undefined) {
      // Nothing beyond the posted line (roleplay): the reply goes, rather than a "Done." (2026-12-17). A look's card stays.
      if (!outcome.reply && !outcome.embeds?.length) await interaction.deleteReply().catch(() => interaction.editReply({ content: 'Posted.', components: [] }).catch(() => {}));
      else await interaction.editReply({ content: outcome.reply, embeds: outcome.embeds ?? [], components: [] });
      // A map too long for one message (2026-12-18): the rest privately, as /map sends it; place names never ping.
      for (const part of outcome.more ?? []) {
        await interaction.followUp({ content: part, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }).catch(() => {});
      }
      return outcome;
    }
    if (round >= DO_RETRY_ROUNDS) {
      await interaction.editReply({ content: `${outcome.reply}\n${quoted}`, components: [] });
      return null;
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
      await interaction.editReply({ content: `Not sent. Use \`/${interaction.commandName}\` again when you're ready.\n${quoted}`, components: [] }).catch(() => {});
      return null;
    }
    const left = outcome.retryAt - clock.now();
    const trying = { content: left > 0 ? `Trying again in ${Math.ceil(left / 1000)}s…` : 'Trying again…', components: [] };
    // If the press can't be answered, the command's own reply still can (review).
    await press.update(trying).catch(() => interaction.editReply(trying).catch(() => {}));
    if (left + MARGIN_MS > 0) await clock.sleep(left + MARGIN_MS);
  }
}
