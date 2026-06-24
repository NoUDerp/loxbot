import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { holderContents } from '../world/inventory.js';
import { giveOne } from '../world/trading.js';
import type { Command } from '../types.js';

const give: Command = {
  data: new SlashCommandBuilder().setName('give').setDescription('Give an item to someone at your location.')
    .addUserOption((o) => o.setName('to').setDescription('Who to give to').setRequired(true)),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const target = interaction.options.getUser('to', true);
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a location to give items.', ephemeral: true });
      return;
    }
    if (target.id === userId) {
      await interaction.reply({ content: "You can't give to yourself.", ephemeral: true });
      return;
    }
    const { stacks, instances } = holderContents(db, { type: 'player', id: userId });
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) {
      await interaction.reply({ content: 'You have nothing to give.', ephemeral: true });
      return;
    }
    const select = new StringSelectMenuBuilder().setCustomId('give:item').setPlaceholder('Give what?').addOptions(options.slice(0, 25));
    await interaction.reply({ content: `Choose an item to give to ${target}:`, ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
    collector.on('collect', async (i) => {
      collector.stop('done');
      await i.deferUpdate();
      const [kind, ref] = i.values[0].split(':');
      const result = kind === 'instance'
        ? giveOne(db, userId, target.id, { kind: 'instance', instanceId: Number(ref) }, Date.now())
        : giveOne(db, userId, target.id, { kind: 'stack', itemId: ref, qty: 1 }, Date.now());
      const name = kind === 'instance' ? 'the item' : getItemDef(db, ref)?.name ?? ref;
      await interaction.editReply({ content: result.ok ? `You give ${name} to ${target}.` : `Cannot give: ${result.reason}`, components: [] });
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'Give cancelled (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default give;
