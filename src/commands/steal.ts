import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { holderContents } from '../world/inventory.js';
import { attemptSteal, stealItem } from '../world/trading.js';
import { setMemberWantedRole } from '../discord/wantedRole.js';
import { feedWhere, feedWho, postModFeed, signAsAI } from '../discord/aiIdentity.js';
import type { Command } from '../types.js';

const steal: Command = {
  data: new SlashCommandBuilder().setName('steal').setDescription('Attempt to steal from someone at your location.')
    .addUserOption((o) => o.setName('from').setDescription('Who to steal from').setRequired(true)),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const victim = interaction.options.getUser('from', true);
    const outcome = attemptSteal(db, userId, victim.id, Date.now(), Math.random);

    if (outcome.outcome === 'rejected') {
      await interaction.editReply({ content: outcome.reason });
      return;
    }
    if (outcome.outcome === 'empty') {
      await interaction.editReply({ content: 'They have nothing worth taking.' });
      return;
    }
    if (outcome.outcome === 'caught') {
      await interaction.editReply({ content: 'You were caught in the act!' });
      if (interaction.guild) await setMemberWantedRole(interaction.guild, db, userId, true);
      const player = getPlayer(db, userId);
      if (player?.current_location_id) {
        const channel = await interaction.client.channels.fetch(player.current_location_id).catch(() => null);
        if (channel && 'isSendable' in channel && channel.isSendable()) {
          await channel.send(signAsAI(db, `⚠️ ${interaction.user} is caught trying to rob ${victim}!`)).catch(() => {});
        }
      }
      await postModFeed(interaction.client, db,
        `⚠️ Theft: ${feedWho(db, userId)} caught robbing ${feedWho(db, victim.id)}${feedWhere(player?.current_location_id)}.`);
      return;
    }

    // success — peek then pick
    const { stacks, instances } = holderContents(db, { type: 'player', id: victim.id });
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) {
      await interaction.editReply({ content: 'Their pockets turned out empty.' });
      return;
    }
    const select = new StringSelectMenuBuilder().setCustomId('steal:item').setPlaceholder('Take what?').addOptions(options.slice(0, 25));
    await interaction.editReply({ content: `You slip a hand into ${victim}'s belongings — take what?`, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
    collector.on('collect', async (i) => {
      collector.stop('done');
      await i.deferUpdate();
      const [kind, ref] = i.values[0].split(':');
      const result = kind === 'instance'
        ? stealItem(db, userId, victim.id, { kind: 'instance', instanceId: Number(ref) }, Date.now())
        : stealItem(db, userId, victim.id, { kind: 'stack', itemId: ref, qty: 1 }, Date.now());
      const name = kind === 'instance' ? 'the item' : getItemDef(db, ref)?.name ?? ref;
      await interaction.editReply({ content: result.ok ? `You lift ${name}.` : `It slips away: ${result.reason}`, components: [] });
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'You think better of it (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default steal;
