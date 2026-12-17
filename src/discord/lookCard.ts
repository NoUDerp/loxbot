/**
 * The private card for a look, shared by `/look` and a `/do` look: the whole
 * profile, what knowing them shows, and how well the looker knows them. No
 * balance, mood numbers or location.
 */
import { EmbedBuilder } from 'discord.js';
import type { LookSeen } from '../world/look.js';
import { familiarityTier } from '../world/familiarity.js';

export function lookEmbed(out: LookSeen, aiName: string): EmbedBuilder {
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
    value: out.insights.length ? out.insights.join('\n') : "*Nothing more yet: you'll read more as you get to know them.*",
    inline: false,
  });
  if (p.portraitUrl) embed.setThumbnail(p.portraitUrl);
  const gain = out.gained > 0 ? ` · +${out.gained} from this look` : '';
  embed.setFooter({ text: `You know ${p.name}: ${out.familiarity} (${familiarityTier(out.familiarity)})${gain} · ${aiName}` });
  return embed;
}
