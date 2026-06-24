import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { dropInstance, dropStack, holderContents } from '../world/inventory.js';
import type { Command } from '../types.js';

const drop: Command = {
  data: new SlashCommandBuilder().setName('drop').setDescription('Drop an item at your current location.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a location to drop items.', ephemeral: true });
      return;
    }
    const { stacks, instances } = holderContents(db, { type: 'player', id: userId });
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) {
      await interaction.reply({ content: 'You have nothing to drop.', ephemeral: true });
      return;
    }
    const select = new StringSelectMenuBuilder().setCustomId('drop:item').setPlaceholder('Drop what?').addOptions(options.slice(0, 25));
    await interaction.reply({ content: 'Choose an item to drop:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
    collector.on('collect', async (i) => {
      collector.stop('done');
      await i.deferUpdate();
      const [kind, ref] = i.values[0].split(':');
      const result = kind === 'instance'
        ? dropInstance(db, userId, Number(ref), Date.now())
        : dropStack(db, userId, ref, 1);
      await interaction.editReply({ content: result.ok ? 'Dropped.' : `Cannot drop: ${result.reason}`, components: [] });
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'Drop cancelled (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default drop;
