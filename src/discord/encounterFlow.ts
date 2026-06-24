import { ActionRowBuilder, ComponentType, StringSelectMenuBuilder } from 'discord.js';
import type { ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { buildMovementDeps } from './movementDeps.js';
import { availableEncounters, resolveEncounter } from '../world/encounters.js';

async function resolveAndReport(interaction: ChatInputCommandInteraction, method: string, encounterId: string, name: string): Promise<string> {
  const db = getDb(interaction.guildId!);
  const userId = interaction.user.id;
  const out = resolveEncounter(db, userId, method, encounterId, Date.now(), Math.random);
  if (out.outcome === 'rejected') return out.reason;
  if (out.outcome === 'escaped') return `You lose the fight with ${name} but barely escape with your life.`;
  if (out.outcome === 'won') {
    const loot = out.drops.map((d) => `${d.qty}× ${getItemDef(db, d.itemId)?.name ?? d.itemId}`).join(', ');
    return `You best the ${name}! ${loot ? `Loot: ${loot}.` : 'You find nothing of value.'}`;
  }
  // died
  const deps = buildMovementDeps(interaction.client, db);
  await deps.revokeView(userId, out.fromLocationId);
  await deps.grantView(userId, out.respawnLocationId);
  await deps.announce(out.fromLocationId, `💀 ${interaction.user} is slain by ${name}. Their corpse remains.`);
  await deps.refreshPresence?.(out.fromLocationId);
  await deps.refreshPresence?.(out.respawnLocationId);
  return 'You are slain. You awaken at the respawn point — your corpse lies where you fell.';
}

export async function runEncounter(interaction: ChatInputCommandInteraction, method: string): Promise<void> {
  const db = getDb(interaction.guildId!);
  const userId = interaction.user.id;
  const player = getPlayer(db, userId);
  if (!player || player.state !== 'active' || !player.current_location_id) {
    await interaction.reply({ content: 'You must be at a location to do that.', ephemeral: true });
    return;
  }
  const verb = method === 'monster' ? 'hunt' : 'pillage';
  const options = availableEncounters(db, userId, method, Date.now());
  if (options.length === 0) {
    await interaction.reply({ content: `There is nothing to ${verb} here.`, ephemeral: true });
    return;
  }
  if (options.length === 1) {
    await interaction.reply({ content: await resolveAndReport(interaction, method, options[0].id, options[0].name), ephemeral: true });
    return;
  }
  const select = new StringSelectMenuBuilder().setCustomId('encounter:pick').setPlaceholder(`What to ${verb}?`)
    .addOptions(options.slice(0, 25).map((e) => ({ label: e.name, value: e.id })));
  await interaction.reply({ content: `Choose your target:`, ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
  const reply = await interaction.fetchReply();
  const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
  collector.on('collect', async (i) => {
    collector.stop('done');
    await i.deferUpdate();
    const enc = options.find((e) => e.id === i.values[0]);
    const content = enc ? await resolveAndReport(interaction, method, enc.id, enc.name) : 'That target is gone.';
    await interaction.editReply({ content, components: [] });
  });
  collector.on('end', async (_c, reason) => {
    if (reason !== 'done') await interaction.editReply({ content: 'You stand down (timed out).', components: [] }).catch(() => {});
  });
}
