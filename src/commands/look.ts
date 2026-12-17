import { EmbedBuilder, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getWorldAiName } from '../db/repositories/config.js';
import { NO_PINGS, sendNarration } from '../discord/aiIdentity.js';
import { findTarget, lookAt, noticeLine, shouldPostNotice, type LookOutcome } from '../world/look.js';
import { perceptionTier } from '../world/skills.js';
import type { Command, Db } from '../types.js';

/**
 * The private card for a look: the whole profile, what Perception noticed, and
 * the looker's own Perception. No balance, mood numbers or location.
 */
export function lookEmbed(out: Extract<LookOutcome, { ok: true }>, aiName: string): EmbedBuilder {
  const p = out.profile;
  const embed = new EmbedBuilder()
    .setTitle(p.name)
    .setDescription(p.bio ?? '*No bio.*')
    .addFields(
      { name: 'Species', value: p.species, inline: true },
      { name: 'Pronouns', value: p.pronouns ?? '—', inline: true },
      { name: 'Origin', value: p.origin ?? '—', inline: true },
      { name: 'Demeanor', value: p.demeanor ?? '—', inline: true },
    );
  embed.addFields({
    name: 'What you notice',
    value: out.insights.length ? out.insights.join('\n') : '*Nothing more. A sharper eye (Perception 15+) would read more.*',
    inline: false,
  });
  if (p.portraitUrl) embed.setThumbnail(p.portraitUrl);
  const gain = out.gained > 0 ? ` · +${out.gained} from this look` : '';
  embed.setFooter({ text: `Your Perception: ${out.perception} (${perceptionTier(out.perception)})${gain} · ${aiName}` });
  return embed;
}

/** The command, with the database and clock passed in (tests pass their own). */
export async function runLook(interaction: ChatInputCommandInteraction, db: Db, now: number = Date.now()): Promise<void> {
  const target = findTarget(db, interaction.user.id, interaction.options.getString('who', true));
  if ('error' in target) {
    await interaction.editReply({ content: target.error, allowedMentions: NO_PINGS });
    return;
  }
  const targetId = target.id;
  const out = lookAt(db, interaction.user.id, targetId, now);
  if (!out.ok) {
    await interaction.editReply({ content: out.message, allowedMentions: NO_PINGS });
    return;
  }
  let content = '';
  if (out.noticed) {
    content = `**${out.profile.name}** noticed you looking.`;
    // A public card in the place, at most once an hour for this pair.
    if (shouldPostNotice(db, interaction.user.id, targetId, now)) {
      const channel = await interaction.client.channels.fetch(out.locationId).catch(() => null);
      if (channel && 'isSendable' in channel && channel.isSendable()) {
        await sendNarration(channel, db, noticeLine(out.profile.name, out.lookerName));
      }
    }
  }
  await interaction.editReply({ content, embeds: [lookEmbed(out, getWorldAiName(db))], allowedMentions: NO_PINGS });
}

const look: Command = {
  data: new SlashCommandBuilder()
    .setName('look')
    .setDescription('Look another character here over: their profile, and what your Perception notices.')
    .addStringOption((o) => o.setName('who').setDescription('A character in your location').setRequired(true).setAutocomplete(true).setMaxLength(100)),
  async execute(interaction) {
    await runLook(interaction, getDb(interaction.guildId!));
  },
};

export default look;
