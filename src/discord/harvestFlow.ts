import type { ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getSession } from '../db/repositories/miningSessions.js';
import { availableResources, FULL_PACK, startSession, biomeResourceFor } from '../world/mining.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { getPlayer } from '../db/repositories/players.js';
import { askChoice } from './reactionPrompt.js';

function etaText(endsAt: number): string {
  const mins = Math.max(1, Math.round((endsAt - Date.now()) / 60000));
  return `~${mins} min`;
}

function begin(db: ReturnType<typeof getDb>, userId: string, method: string, itemId: string): string {
  const result = startSession(db, userId, method, itemId, Date.now());
  if (!result.ok) return result.reason ?? 'Cannot start.';
  const name = getItemDef(db, itemId)?.name ?? itemId;
  const verb = method === 'mine' ? 'Mining' : 'Gathering';
  return `${result.full ? FULL_PACK : ''}${verb} ${name} — ready in ${etaText(result.endsAt!)}. You'll collect your share when it finishes.`;
}

export async function runHarvest(interaction: ChatInputCommandInteraction, method: string): Promise<void> {
  const db = getDb(interaction.guildId!);
  const userId = interaction.user.id;
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    await interaction.editReply({ content: 'You must be at a location to do that.' });
    return;
  }
  const existing = getSession(db, userId);
  if (existing) {
    const name = getItemDef(db, existing.item_id)?.name ?? existing.item_id;
    await interaction.editReply({ content: `You're already harvesting ${name} — ready in ${etaText(existing.ends_at)}.` });
    return;
  }
  const options = availableResources(db, player.current_location_id, method).filter((r) => biomeResourceFor(db, player.current_location_id!, r.item_id));
  if (options.length === 0) {
    await interaction.editReply({ content: `There's nothing to ${method} here.` });
    return;
  }
  if (options.length === 1) {
    await interaction.editReply({ content: begin(db, userId, method, options[0].item_id) });
    return;
  }
  const itemId = await askChoice(interaction, `What to ${method}?`, options.map((r) => ({
    label: getItemDef(db, r.item_id)?.name ?? r.item_id,
    value: r.item_id,
  })));
  if (!itemId) {
    await interaction.editReply({ content: 'Cancelled (timed out).', components: [] }).catch(() => {});
    return;
  }
  await interaction.editReply({ content: begin(db, userId, method, itemId), components: [] });
}
