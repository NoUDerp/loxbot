import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { conditionFor } from '../world/weatherEffects.js';
import type { Command, Db } from '../types.js';

export function weatherSummary(db: Db, userId: string): { ok: boolean; message: string } {
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    return { ok: false, message: 'You need a character at a location to check the weather.' };
  }
  const cond = conditionFor(db, player.current_location_id);
  if (!cond) {
    return { ok: true, message: 'The air here is calm — no weather to speak of.' };
  }
  const emoji = cond.emoji ? `${cond.emoji} ` : '';
  const effect = cond.blocks_travel
    ? 'Travel is blocked.'
    : cond.travel_multiplier !== 1
      ? `Travel takes ×${cond.travel_multiplier} as long.`
      : 'Travel is unaffected.';
  return { ok: true, message: `${emoji}**${cond.name}** — ${cond.description || 'Current conditions.'}\n${effect}` };
}

const weather: Command = {
  data: new SlashCommandBuilder().setName('weather').setDescription('Check the weather where you are.'),
  async execute(interaction) {
    const result = weatherSummary(getDb(interaction.guildId!), interaction.user.id);
    await interaction.reply({ content: result.message, ephemeral: true });
  },
};

export default weather;
