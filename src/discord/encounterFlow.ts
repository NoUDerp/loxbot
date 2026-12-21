import type { ChatInputCommandInteraction } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { buildMovementDeps } from './movementDeps.js';
import { availableEncounters, resolveEncounter, applyEncounterDeath } from '../world/encounters.js';
import { narrationFor } from './narratedLine.js';
import { PRIVATE_SUMMARY_MAX, summarize } from '../lib/changeSummary.js';
import { NO_PINGS } from './aiIdentity.js';
import { askChoice } from './reactionPrompt.js';

/**
 * The AI writes one flavor sentence; the outcome and loot always come from code, in bold above it (2026-12-21, as
 * `/do`'s posts). A private reply: only the hunter sees it. Falls back to the static result line, which says it all.
 */
async function narrateResult(
  interaction: ChatInputCommandInteraction,
  locationId: string | null | undefined,
  name: string,
  staticLine: string,
  storyBeat: string,
  summary: string,
): Promise<string> {
  if (!locationId) return staticLine;
  const db = getDb(interaction.guildId!);
  const flavor = await narrationFor(db, locationId, storyBeat, { kind: 'encounter', keep: [name], actorId: interaction.user.id });
  return flavor ? `**${summary}**\n*${flavor}*` : staticLine;
}

async function resolveAndReport(interaction: ChatInputCommandInteraction, method: string, encounterId: string, name: string): Promise<string> {
  const db = getDb(interaction.guildId!);
  const userId = interaction.user.id;
  const me = getPlayer(db, userId);
  const locationId = me?.current_location_id;
  const actor = me?.character_name ?? 'Someone';
  const out = resolveEncounter(db, userId, method, encounterId, Date.now(), Math.random);
  if (out.outcome === 'rejected') return out.reason;
  if (out.outcome === 'escaped') {
    const line = `You lose the fight with ${name} but barely escape with your life.`;
    return narrateResult(interaction, locationId, name, line, line, (method === 'monster' ? summarize.fightLost : summarize.raidLost)(actor, name));
  }
  if (out.outcome === 'won') {
    const loot = out.drops.map((d) => `${d.qty}× ${getItemDef(db, d.itemId)?.name ?? d.itemId}`).join(', ');
    const lootLine = loot ? `Loot: ${loot}.` : 'You find nothing of value.';
    const drops = out.drops.map((d): [number, string] => [d.qty, getItemDef(db, d.itemId)?.name ?? d.itemId]);
    return narrateResult(interaction, locationId, name, `You best the ${name}! ${lootLine}`, `You best the ${name}!`, (method === 'monster' ? summarize.fightWon : summarize.raidWon)(actor, name, drops, PRIVATE_SUMMARY_MAX));
  }
  // died
  await applyEncounterDeath(buildMovementDeps(interaction.client, db), userId, out, name);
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
  const enc = await askChoice(interaction, `What to ${verb}?`, options.map((e) => ({ label: e.name, value: e })));
  if (!enc) {
    await interaction.editReply({ content: 'You stand down (timed out).', components: [] }).catch(() => {});
    return;
  }
  const content = await resolveAndReport(interaction, method, enc.id, enc.name);
  await interaction.editReply({ content, components: [], allowedMentions: NO_PINGS });
}
