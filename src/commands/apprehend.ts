// src/commands/apprehend.ts
import { SlashCommandBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { apprehend } from '../world/law.js';
import { buildMovementDeps } from '../discord/movementDeps.js';
import { setMemberWantedRole } from '../discord/wantedRole.js';
import { feedWhere, feedWho, postModFeed } from '../discord/aiIdentity.js';
import type { Command } from '../types.js';

const apprehendCmd: Command = {
  data: new SlashCommandBuilder()
    .setName('apprehend')
    .setDescription('Take down a wanted character present with you.')
    .addUserOption((o) => o.setName('player').setDescription('Whom do you apprehend?').setRequired(true)),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const target = interaction.options.getUser('player', true);
    const res = apprehend(db, interaction.user.id, target.id, Date.now());
    if (!res.ok) {
      await interaction.editReply({ content: `Cannot apprehend: ${res.reason}` });
      return;
    }
    const deps = buildMovementDeps(interaction.client, db);
    await deps.revokeView(target.id, res.fromLocationId!);
    await deps.grantView(target.id, res.respawnLocationId!);
    if (interaction.guild) await setMemberWantedRole(interaction.guild, db, target.id, false);
    const name = getPlayer(db, target.id)?.character_name ?? target.username;
    await deps.announce(res.fromLocationId!, `⚖️ ${interaction.user} apprehends the wanted ${name}. Their corpse remains where they fell.`);
    await deps.refreshPresence?.(res.fromLocationId!);
    await deps.refreshPresence?.(res.respawnLocationId!);
    await interaction.editReply({ content: `You apprehend ${name}. Justice is served.` });
    await postModFeed(interaction.client, db,
      `⚖️ Apprehend: ${feedWho(db, interaction.user.id)} took down ${feedWho(db, target.id)}${feedWhere(res.fromLocationId)}.`);
  },
};
export default apprehendCmd;
