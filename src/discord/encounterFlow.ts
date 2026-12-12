import { ActionRowBuilder, ComponentType, StringSelectMenuBuilder } from 'discord.js';
import type { ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { buildMovementDeps } from './movementDeps.js';
import { availableEncounters, resolveEncounter } from '../world/encounters.js';
import { narrationFor } from './narratedLine.js';
import { NO_PINGS } from './aiIdentity.js';

/**
 * The AI writes one flavor sentence; the outcome and loot always come from code,
 * as subtext beneath it. Falls back to the static result line.
 */
async function narrateResult(
  interaction: ChatInputCommandInteraction,
  locationId: string | null | undefined,
  name: string,
  staticLine: string,
  storyBeat: string,
  facts: string,
): Promise<string> {
  if (!locationId) return staticLine;
  const db = getDb(interaction.guildId!);
  const flavor = await narrationFor(db, locationId, storyBeat, { kind: 'encounter', keep: [name], actorId: interaction.user.id });
  return flavor ? `*${flavor}*\n-# ${facts}` : staticLine;
}

async function resolveAndReport(interaction: ChatInputCommandInteraction, method: string, encounterId: string, name: string): Promise<string> {
  const db = getDb(interaction.guildId!);
  const userId = interaction.user.id;
  const locationId = getPlayer(db, userId)?.current_location_id;
  const out = resolveEncounter(db, userId, method, encounterId, Date.now(), Math.random);
  if (out.outcome === 'rejected') return out.reason;
  if (out.outcome === 'escaped') {
    const line = `You lose the fight with ${name} but barely escape with your life.`;
    return narrateResult(interaction, locationId, name, line, line, 'Defeated · you escaped with your life.');
  }
  if (out.outcome === 'won') {
    const loot = out.drops.map((d) => `${d.qty}× ${getItemDef(db, d.itemId)?.name ?? d.itemId}`).join(', ');
    const lootLine = loot ? `Loot: ${loot}.` : 'You find nothing of value.';
    return narrateResult(interaction, locationId, name, `You best the ${name}! ${lootLine}`, `You best the ${name}!`, `Victory · ${lootLine}`);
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
    await interaction.editReply({ content: 'You must be at a location to do that.' });
    return;
  }
  const verb = method === 'monster' ? 'hunt' : 'pillage';
  const options = availableEncounters(db, userId, method, Date.now());
  if (options.length === 0) {
    await interaction.editReply({ content: `There is nothing to ${verb} here.` });
    return;
  }
  if (options.length === 1) {
    await interaction.editReply({ content: await resolveAndReport(interaction, method, options[0].id, options[0].name), allowedMentions: NO_PINGS });
    return;
  }
  const select = new StringSelectMenuBuilder().setCustomId('encounter:pick').setPlaceholder(`What to ${verb}?`)
    .addOptions(options.slice(0, 25).map((e) => ({ label: e.name, value: e.id })));
  await interaction.editReply({ content: `Choose your target:`, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
  const reply = await interaction.fetchReply();
  const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
  collector.on('collect', async (i) => {
    collector.stop('done');
    await i.deferUpdate();
    const enc = options.find((e) => e.id === i.values[0]);
    const content = enc ? await resolveAndReport(interaction, method, enc.id, enc.name) : 'That target is gone.';
    await interaction.editReply({ content, components: [], allowedMentions: NO_PINGS });
  });
  collector.on('end', async (_c, reason) => {
    if (reason !== 'done') await interaction.editReply({ content: 'You stand down (timed out).', components: [] }).catch(() => {});
  });
}
