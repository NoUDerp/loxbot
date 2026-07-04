import { EmbedBuilder } from 'discord.js';
import type { CharacterSheet } from '../types.js';

export function characterEmbed(sheet: CharacterSheet, aiName?: string): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(sheet.name)
    .setDescription(sheet.bio ?? '*No bio yet.*')
    .addFields(
      { name: 'Species', value: sheet.species, inline: true },
      { name: 'Pronouns', value: sheet.pronouns ?? '—', inline: true },
      { name: 'Origin', value: sheet.origin ?? '—', inline: true },
      { name: 'Demeanor', value: sheet.demeanor ?? '—', inline: true },
      { name: 'Credits', value: String(sheet.balance), inline: true },
      { name: 'Location', value: sheet.locationName ?? 'In transit', inline: true },
      { name: 'Mood', value: `😊 ${sheet.mood.happiness}  ⚡ ${sheet.mood.energy}  🛋 ${sheet.mood.comfort}  💬 ${sheet.mood.sociability}`, inline: false },
    );
  if (sheet.portraitUrl) embed.setThumbnail(sheet.portraitUrl);
  if (aiName) embed.setFooter({ text: aiName });
  return embed;
}
