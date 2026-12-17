import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, ComponentType,
  MessageFlags, StringSelectMenuBuilder,
  type ButtonInteraction, type GuildMember,
} from 'discord.js';
import { editedFields, orientationModal } from './characterEdit.js';
import {
  getOrientationButton, getOrientationChannelId, getTraitOptions, getWorldAiName, setOrientationButton,
} from '../db/repositories/config.js';
import type { Db } from '../types.js';
import type { Client, InteractionReplyOptions, InteractionUpdateOptions } from 'discord.js';
import { listSpecies } from '../db/repositories/species.js';
import { getPlayer } from '../db/repositories/players.js';
import { getDb } from '../db/connection.js';
import { registerCharacter, whereToStart } from '../commands/register.js';
import { readsMessages } from '../lib/intents.js';
import { postsAsCharacterNow } from '../world/characterPosts.js';
import { makeVisibilityFns } from './visibility.js';
import { refreshPresence } from './presenceDisplay.js';
import { removeRoomMember } from './roomThreads.js';
import { recordDiscovery } from '../world/discovery.js';
import { setCharacterNickname } from './identity.js';
import { buildCharacterSheet } from '../world/character.js';
import { characterEmbed } from './characterSheet.js';
import { checkProfileAfterSave, narratorNote } from './profileCheck.js';
import { startOver, startOverProblem, type StartOverResult } from '../world/startOver.js';

export const BEGIN_BUTTON_ID = 'orientation:begin';

const beginButton = () => new ButtonBuilder().setCustomId(BEGIN_BUTTON_ID).setLabel('Begin Orientation').setStyle(ButtonStyle.Primary);

/** The standing message in the orientation channel (2026-12-16). */
export const STANDING_TEXT = '**Welcome.** Press **Begin Orientation** to make your character. '
  + 'Already have one? The same button lets you start over from scratch.';

/**
 * Post the standing Begin Orientation message in the orientation channel, and
 * delete the one posted before. Returns why it couldn't be posted, or null.
 */
export async function postOrientationButton(client: Client, db: Db, channelId: string): Promise<string | null> {
  const previous = getOrientationButton(db);
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel || channel.type !== ChannelType.GuildText) return "I can't see that channel, or it isn't a text channel";
  let messageId: string;
  try {
    const sent = await channel.send({ content: STANDING_TEXT, components: [new ActionRowBuilder<ButtonBuilder>().addComponents(beginButton())] });
    messageId = sent.id;
  } catch (error) {
    console.warn('orientation: could not post the standing button', error);
    return "I couldn't post in that channel; check that I can view it and send messages there";
  }
  setOrientationButton(db, channelId, messageId);
  if (previous && previous.messageId !== messageId) {
    const old = await client.channels.fetch(previous.channelId).catch(() => null);
    if (old?.isTextBased()) await old.messages.delete(previous.messageId).catch(() => {});
  }
  return null;
}

function startOverText(name: string): string {
  return `You already have a character, **${name}**.\n\n`
    + `**Start over from scratch?** ${name} will be deleted for good: their money, items, places found, rooms and profile. `
    + 'Your new character starts fresh, with the usual starting money. Posts already made stay where they are.\n\n'
    + `${name} stays until you finish the new character's form, so if you stop partway, nothing changes.`;
}

const RULES_TEXT =
  'Welcome aboard. Before you begin: be kind to other players, follow server rules, '
  + "and roleplay in good faith. Click \"I Agree\" to continue.";

const AGE_CONSENT_TEXT =
  'This server may contain mature themes. By continuing you confirm that you are old '
  + 'enough, per Discord\'s Terms of Service, to participate. Click "I Confirm" to continue.';

const TIMEOUT_TEXT = 'Orientation timed out — start again from the orientation channel.';

export async function greetNewMember(member: GuildMember): Promise<void> {
  const db = getDb(member.guild.id);
  const channelId = getOrientationChannelId(db);
  if (!channelId) return;
  const channel = await member.client.channels.fetch(channelId).catch(() => null);
  if (!channel || channel.type !== ChannelType.GuildText) return;
  await channel.send({
    content: `Welcome, <@${member.id}>. When you're ready, begin your orientation.`,
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(beginButton())],
  }).catch(() => {});
}

export async function runOrientation(interaction: ButtonInteraction): Promise<void> {
  const db = getDb(interaction.guildId!);
  const member = await interaction.guild!.members.fetch(interaction.user.id);

  const speciesOptions = listSpecies(db);
  if (speciesOptions.length === 0) {
    await interaction.reply({
      content: 'No species are configured yet. Ask a GM to add one before you register.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const filter = (i: { user: { id: string } }) => i.user.id === interaction.user.id;

  // A player with a character may start over from scratch, once they confirm (2026-12-16).
  const current = getPlayer(db, interaction.user.id);
  let startingOver = false;
  let show = async (options: InteractionUpdateOptions) => {
    await interaction.reply({ ...(options as InteractionReplyOptions), flags: MessageFlags.Ephemeral });
  };
  if (current?.state === 'active') {
    const problem = startOverProblem(db, interaction.user.id, Date.now());
    if (problem) {
      await interaction.reply({
        content: `You already have a character, **${current.character_name}**. You can't start over from scratch right now: ${problem}.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await interaction.reply({
      content: startOverText(current.character_name),
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('orientation:start-over').setLabel('Start over').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('orientation:keep').setLabel('Keep my character').setStyle(ButtonStyle.Secondary),
      )],
      flags: MessageFlags.Ephemeral,
    });
    const prompt = await interaction.fetchReply();
    const choice = await prompt.awaitMessageComponent({ filter, componentType: ComponentType.Button, time: 300_000 }).catch(() => null);
    if (!choice || choice.customId !== 'orientation:start-over') {
      const content = `You keep **${current.character_name}**. Nothing changed.`;
      if (choice) await choice.update({ content, components: [] }).catch(() => {});
      else await interaction.editReply({ content, components: [] }).catch(() => {});
      return;
    }
    startingOver = true;
    show = async (options) => { await choice.update(options); };
  }
  /** " X is unchanged." when starting over and the old character is still there (another wizard may have replaced it). */
  const unchanged = () => {
    const now = startingOver ? getPlayer(db, interaction.user.id) : undefined;
    return now?.state === 'active' && now.created_at === current!.created_at ? ` **${current!.character_name}** is unchanged.` : '';
  };

  await show({
    content: RULES_TEXT,
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('orientation:rules').setLabel('I Agree').setStyle(ButtonStyle.Primary),
      ),
    ],
  });
  const msg = await interaction.fetchReply();

  try {
    const agree = await msg.awaitMessageComponent({
      filter,
      componentType: ComponentType.Button,
      time: 300_000,
    });
    await agree.update({
      content: AGE_CONSENT_TEXT,
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId('orientation:age').setLabel('I Confirm').setStyle(ButtonStyle.Primary),
        ),
      ],
    });

    const confirm = await msg.awaitMessageComponent({
      filter,
      componentType: ComponentType.Button,
      time: 300_000,
    });

    const speciesSelect = new StringSelectMenuBuilder()
      .setCustomId('orientation:species')
      .setPlaceholder('Species')
      .addOptions(speciesOptions.slice(0, 25).map((value) => ({ label: value, value })));
    const pronounsSelect = new StringSelectMenuBuilder()
      .setCustomId('orientation:pronouns')
      .setPlaceholder('Pronouns (optional; you can type your own in the next step)')
      .addOptions(getTraitOptions(db, 'pronouns').slice(0, 25).map((value) => ({ label: value, value })));
    const originSelect = new StringSelectMenuBuilder()
      .setCustomId('orientation:origin')
      .setPlaceholder('Origin')
      .addOptions(getTraitOptions(db, 'origin').slice(0, 25).map((value) => ({ label: value, value })));
    const demeanorSelect = new StringSelectMenuBuilder()
      .setCustomId('orientation:demeanor')
      .setPlaceholder('Demeanor')
      .addOptions(getTraitOptions(db, 'demeanor').slice(0, 25).map((value) => ({ label: value, value })));
    const continueButton = new ButtonBuilder()
      .setCustomId('orientation:continue')
      .setLabel('Continue')
      .setStyle(ButtonStyle.Primary);

    await confirm.update({
      content: 'Set up your character:',
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(speciesSelect),
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(pronounsSelect),
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(originSelect),
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(demeanorSelect),
        new ActionRowBuilder<ButtonBuilder>().addComponents(continueButton),
      ],
    });

    let species: string | undefined;
    let pronouns: string | undefined;
    let origin: string | undefined;
    let demeanor: string | undefined;
    let continueInteraction: ButtonInteraction | undefined;

    for (;;) {
      const c = await msg.awaitMessageComponent({ filter, time: 300_000 });
      if (c.isStringSelectMenu()) {
        switch (c.customId) {
          case 'orientation:species':
            species = c.values[0];
            break;
          case 'orientation:pronouns':
            pronouns = c.values[0];
            break;
          case 'orientation:origin':
            origin = c.values[0];
            break;
          case 'orientation:demeanor':
            demeanor = c.values[0];
            break;
          default:
            break;
        }
        await c.deferUpdate();
        continue;
      }
      if (c.isButton() && c.customId === 'orientation:continue') {
        if (!species) {
          await c.reply({ content: 'Pick a species first.', flags: MessageFlags.Ephemeral });
          continue;
        }
        continueInteraction = c;
        break;
      }
    }

    const c = continueInteraction!;
    // Name, pronouns (typed freely, starting from the menu's pick: 2026-12-16), bio and portrait.
    // Each wizard's form has its own id, so a submit can't reach another open wizard (review, 2026-12-16).
    const modalId = `orientation:modal:${interaction.id}`;
    const modal = orientationModal(pronouns, modalId);
    await c.showModal(modal);

    const sub = await c.awaitModalSubmit({
      filter: (i) => i.user.id === interaction.user.id && i.guildId === interaction.guildId && i.customId === modalId,
      time: 300_000,
    });

    let saved = false;
    try {
      const { name, pronouns: typed, bio, portraitUrl } = editedFields((id) => sub.fields.getTextInputValue(id));

      const input = {
        userId: interaction.user.id,
        name,
        species: species!,
        now: Date.now(),
        profile: { bio, pronouns: typed, origin, demeanor, portraitUrl },
      };
      // Starting over deletes the old character in the same transaction that saves the new one.
      const res: StartOverResult = startingOver ? startOver(db, input, Math.random) : registerCharacter(db, input, Math.random);

      if (!res.ok || !res.spawnId) {
        await sub.reply({ content: `${res.message}${unchanged()}`, flags: MessageFlags.Ephemeral });
        return;
      }

      // Saved. Answer the form now (Discord allows 3 seconds), then do the Discord steps,
      // best-effort, so a hiccup can't report the save as failed.
      saved = true;
      // If answering fails, still do the steps below: the character exists either way (review).
      await sub.deferReply({ flags: MessageFlags.Ephemeral }).catch((error) => console.warn('orientation: could not answer the form', error));
      const { grantView, revokeView } = makeVisibilityFns(interaction.client);
      if (startingOver) {
        const old = res.oldLocationId;
        if (old && old !== res.spawnId) {
          await revokeView(interaction.user.id, old).catch(() => {});
          await refreshPresence(interaction.client, db, old).catch(() => {});
        }
        for (const threadId of res.oldRoomThreads ?? []) {
          const thread = await interaction.client.channels.fetch(threadId).catch(() => null);
          if (thread?.isThread()) await thread.delete().catch(() => {});
        }
        // Out of other players' rooms the old character had keys to (review).
        for (const threadId of res.guestRoomThreads ?? []) await removeRoomMember(interaction.client, threadId, interaction.user.id).catch(() => {});
      }
      await grantView(interaction.user.id, res.spawnId).catch((error) => console.error('orientation: grantView failed', error));
      try {
        recordDiscovery(db, interaction.user.id, res.spawnId, Date.now());
      } catch (error) {
        console.error('recordDiscovery (orientation) failed:', error);
      }
      await refreshPresence(interaction.client, db, res.spawnId).catch(() => {});
      await setCharacterNickname(member, name);

      const sheetWith = (note: string | null) => characterEmbed(buildCharacterSheet(db, interaction.user.id)!, getWorldAiName(db), note);
      const posts = postsAsCharacterNow(db, interaction.user.id, readsMessages(interaction.client));
      const welcome = `${startingOver ? `You've started over. ${res.message}` : res.message}\n\n${whereToStart(res.spawnId, !!res.imprisoned, posts)}`;
      await sub.editReply({ content: welcome, embeds: [sheetWith(await narratorNote(db, interaction.user.id))] });
      // Screen the bio now rather than at its first use, and refresh the sheet's note.
      const note = await checkProfileAfterSave(db, interaction.user.id);
      if (note) await sub.editReply({ content: welcome, embeds: [sheetWith(note)] }).catch(() => {});
    } catch (error) {
      console.error('orientation: character creation failed', error);
      const content = saved
        ? 'Your character was made, but something went wrong showing it. Use `/character` to see your sheet.'
        : `Something went wrong creating your character.${unchanged()} Please try again.`;
      if (sub.deferred || sub.replied) await sub.editReply({ content, embeds: [] }).catch(() => sub.followUp({ content, flags: MessageFlags.Ephemeral }).catch(() => {}));
      else await sub.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  } catch (err) {
    console.error('orientation: wizard aborted', err);
    await interaction.editReply({ content: `${TIMEOUT_TEXT}${unchanged()}`, components: [] }).catch(() => {});
  }
}
