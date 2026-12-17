import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder, StringSelectMenuBuilder,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import { getDb } from '../db/connection.js';
import { getTraitOptions, getWorldAiName } from '../db/repositories/config.js';
import { getCharacterProfile, getPlayer } from '../db/repositories/players.js';
import { listSpecies } from '../db/repositories/species.js';
import { editDetails, type SheetView } from '../discord/characterForm.js';
import { characterEmbed } from '../discord/characterSheet.js';
import { keepScreenThrough } from '../ai/profile.js';
import { narratorNote } from '../discord/profileCheck.js';
import { buildCharacterSheet, editTraits, type Trait } from '../world/character.js';
import type { Command, Db } from '../types.js';

/** How long the menus stay open. */
const OPEN_MS = 10 * 60_000;
export const CLOSED = 'These menus have closed: use `/profile` again to change more.';

/**
 * A menu each for species, origin and demeanor, from the server's lists (as
 * orientation offers them), the current pick marked; then the button for
 * name, pronouns, bio and portrait. Discord refuses a menu with no options,
 * repeats, or an option over 100 characters, so those are left out; 25 at most.
 */
export function profileComponents(db: Db, userId: string): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  const prof = getCharacterProfile(db, userId);
  const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
  const menu = (field: Trait, label: string, options: string[], current: string | null) => {
    const usable = [...new Set(options)].filter((o) => o.length > 0 && o.length <= 100).slice(0, 25);
    if (usable.length === 0) return;
    rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId(`profile:${field}`)
        .setPlaceholder(`${label}${current ? `: ${current}` : ''}`.slice(0, 150))
        .addOptions(usable.map((v) => ({ label: v, value: v, default: v === current }))),
    ));
  };
  menu('species', 'Species', listSpecies(db), getPlayer(db, userId)?.species ?? null);
  menu('origin', 'Origin', getTraitOptions(db, 'origin'), prof?.origin ?? null);
  menu('demeanor', 'Demeanor', getTraitOptions(db, 'demeanor'), prof?.demeanor ?? null);
  rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder().setCustomId('profile:details').setLabel('Name, pronouns, bio & portrait').setStyle(ButtonStyle.Secondary),
  ));
  return rows;
}

/**
 * `/profile` (2026-12-17, the user: "the capability to edit one's profile, at
 * least the characteristics and description"): the sheet, with species,
 * origin and demeanor picked again from the server's lists, and the Edit
 * Character form for name, pronouns, bio and portrait. A pick saves at once.
 * `/do` points here when a player asks it to change their profile.
 */
const profile: Command = {
  data: new SlashCommandBuilder()
    .setName('profile')
    .setDescription('Change your character: species, origin, demeanor, name, pronouns, bio and portrait.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    if (!buildCharacterSheet(db, userId)) {
      await interaction.editReply({ content: 'You have not registered a character yet.' });
      return;
    }
    // Once the menus close, a form sent late redraws the sheet without them (review, 2026-12-17).
    let open = true;
    const view: SheetView = (note) => ({
      embeds: [characterEmbed(buildCharacterSheet(db, userId)!, getWorldAiName(db), note)],
      components: open ? profileComponents(db, userId) : [],
    });
    await interaction.editReply({ content: 'Pick from the menus to change a trait; the button changes the rest.', ...view(await narratorNote(db, userId)) });
    const msg = await interaction.fetchReply();
    const until = Date.now() + OPEN_MS;
    for (;;) {
      const c = await msg.awaitMessageComponent({ filter: (i) => i.user.id === userId, time: Math.max(1, until - Date.now()) }).catch(() => null);
      if (!c) {
        open = false;
        await interaction.editReply({ content: CLOSED, components: [] }).catch(() => {});
        return;
      }
      if (c.isStringSelectMenu()) {
        const field = c.customId.replace(/^profile:/, '') as Trait;
        const saved = keepScreenThrough(db, userId, () => editTraits(db, userId, { [field]: c.values[0] }));
        // Redrawn either way: a refused pick isn't left showing, and a list a GM changed is read afresh.
        await c.update(view(await narratorNote(db, userId)));
        if (!saved.ok) await c.followUp({ content: saved.reason ?? 'Nothing was changed.', flags: MessageFlags.Ephemeral });
      } else if (c.isButton()) {
        // Not awaited: while the form is open the menus keep working.
        void editDetails(c, db, view).catch((err: unknown) => console.error('profile edit failed', err));
      }
    }
  },
};

export default profile;
