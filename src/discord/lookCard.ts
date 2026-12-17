/**
 * The private card for a look, shared by `/look` and a `/do` look: the whole
 * profile, what Perception noticed, and the looker's own Perception. No
 * balance, mood numbers or location.
 */
import { EmbedBuilder } from 'discord.js';
import type { LookSeen } from '../world/look.js';
import { perceptionTier } from '../world/skills.js';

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
    value: out.insights.length ? out.insights.join('\n') : '*Nothing more. A sharper eye (Perception 15+) would read more.*',
    inline: false,
  });
  if (p.portraitUrl) embed.setThumbnail(p.portraitUrl);
  const gain = out.gained > 0 ? ` · +${out.gained} from this look` : '';
  embed.setFooter({ text: `Your Perception: ${out.perception} (${perceptionTier(out.perception)})${gain} · ${aiName}` });
  return embed;
}
