import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, ComponentType,
  MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction, type GuildMember,
} from 'discord.js';
import { getOrientationChannelId, getTraitOptions, getWorldAiName } from '../db/repositories/config.js';
import { listSpecies } from '../db/repositories/species.js';
import { getPlayer } from '../db/repositories/players.js';
import { getDb } from '../db/connection.js';
import { registerCharacter } from '../commands/register.js';
import { makeVisibilityFns } from './visibility.js';
import { refreshPresence } from './presenceDisplay.js';
import { recordDiscovery } from '../world/discovery.js';
import { setCharacterNickname } from './identity.js';
import { buildCharacterSheet, CHARACTER_NAME_MAX } from '../world/character.js';
import { characterEmbed } from './characterSheet.js';
import { checkProfileAfterSave, narratorNote } from './profileCheck.js';

export const BEGIN_BUTTON_ID = 'orientation:begin';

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
  const button = new ButtonBuilder().setCustomId(BEGIN_BUTTON_ID).setLabel('Begin Orientation').setStyle(ButtonStyle.Primary);
  await channel.send({
    content: `Welcome, <@${member.id}>. When you're ready, begin your orientation.`,
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)],
  }).catch(() => {});
}

export async function runOrientation(interaction: ButtonInteraction): Promise<void> {
  const db = getDb(interaction.guildId!);
  const member = await interaction.guild!.members.fetch(interaction.user.id);

  if (getPlayer(db, interaction.user.id)?.state === 'active') {
    await interaction.reply({ content: 'You already have a character.', flags: MessageFlags.Ephemeral });
    return;
  }

  const speciesOptions = listSpecies(db);
  if (speciesOptions.length === 0) {
    await interaction.reply({
      content: 'No species are configured yet. Ask a GM to add one before you register.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.reply({
    content: RULES_TEXT,
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('orientation:rules').setLabel('I Agree').setStyle(ButtonStyle.Primary),
      ),
    ],
    flags: MessageFlags.Ephemeral,
  });
  const msg = await interaction.fetchReply();

  const filter = (i: { user: { id: string } }) => i.user.id === interaction.user.id;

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
      .setPlaceholder('Pronouns (optional; type any later with /character → Edit)')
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
    const modal = new ModalBuilder().setCustomId('orientation:modal').setTitle('Character details');
    const nameInput = new TextInputBuilder()
      .setCustomId('name')
      .setLabel('Name')
      .setStyle(TextInputStyle.Short)
      .setMaxLength(CHARACTER_NAME_MAX)
      .setRequired(true);
    const bioInput = new TextInputBuilder()
      .setCustomId('bio')
      .setLabel('Bio (the narrator may use it in public)')
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(false);
    const portraitInput = new TextInputBuilder()
      .setCustomId('portrait')
      .setLabel('Portrait image URL (shown publicly)')
      .setStyle(TextInputStyle.Short)
      .setRequired(false);
    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(nameInput),
      new ActionRowBuilder<TextInputBuilder>().addComponents(bioInput),
      new ActionRowBuilder<TextInputBuilder>().addComponents(portraitInput),
    );
    await c.showModal(modal);

    const sub = await c.awaitModalSubmit({
      filter: (i) => i.user.id === interaction.user.id && i.customId === 'orientation:modal',
      time: 300_000,
    });

    try {
      const name = sub.fields.getTextInputValue('name');
      const bio = sub.fields.getTextInputValue('bio');
      const portrait = sub.fields.getTextInputValue('portrait');

      const res = registerCharacter(
        db,
        {
          userId: interaction.user.id,
          name,
          species: species!,
          now: Date.now(),
          profile: {
            bio: bio || null,
            pronouns,
            origin,
            demeanor,
            portraitUrl: portrait || null,
          },
        },
        Math.random,
      );

      if (!res.ok || !res.spawnId) {
        await sub.reply({ content: res.message, flags: MessageFlags.Ephemeral });
        return;
      }

      const { grantView } = makeVisibilityFns(interaction.client);
      await grantView(interaction.user.id, res.spawnId);
      try {
        recordDiscovery(db, interaction.user.id, res.spawnId, Date.now());
      } catch (error) {
        console.error('recordDiscovery (orientation) failed:', error);
      }
      await refreshPresence(interaction.client, db, res.spawnId).catch(() => {});
      await setCharacterNickname(member, name);

      const sheetWith = (note: string | null) => characterEmbed(buildCharacterSheet(db, interaction.user.id)!, getWorldAiName(db), note);
      await sub.reply({
        content: res.message,
        embeds: [sheetWith(await narratorNote(db, interaction.user.id))],
        flags: MessageFlags.Ephemeral,
      });
      // Screen the bio now rather than at its first use, and refresh the sheet's note.
      const note = await checkProfileAfterSave(db, interaction.user.id);
      if (note) await sub.editReply({ content: res.message, embeds: [sheetWith(note)] }).catch(() => {});
    } catch (error) {
      console.error('orientation: character creation failed', error);
      const content = 'Something went wrong creating your character. Please try again.';
      await sub.reply({ content, flags: MessageFlags.Ephemeral })
        .catch(() => sub.followUp({ content, flags: MessageFlags.Ephemeral }).catch(() => {}));
    }
  } catch (err) {
    console.error('orientation: wizard aborted', err);
    await interaction.editReply({ content: TIMEOUT_TEXT, components: [] }).catch(() => {});
  }
}
