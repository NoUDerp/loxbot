import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { holderContents, pickUpInstance, pickUpStack } from '../world/inventory.js';
import type { Command } from '../types.js';

const pickup: Command = {
  data: new SlashCommandBuilder().setName('pickup').setDescription('Pick up an item at your current location.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a location to pick up items.', ephemeral: true });
      return;
    }
    const { stacks, instances } = holderContents(db, { type: 'location', id: player.current_location_id });
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) {
      await interaction.reply({ content: 'There is nothing here to pick up.', ephemeral: true });
      return;
    }
    const select = new StringSelectMenuBuilder().setCustomId('pickup:item').setPlaceholder('Pick up what?').addOptions(options.slice(0, 25));
    await interaction.reply({ content: 'Choose an item to pick up:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const collector = reply.createMessageComponentCollector({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId });
    collector.on('collect', async (i) => {
      collector.stop('done');
      await i.deferUpdate();
      const [kind, ref] = i.values[0].split(':');
      const result = kind === 'instance'
        ? pickUpInstance(db, userId, Number(ref), Date.now())
        : pickUpStack(db, userId, ref, 1);
      await interaction.editReply({ content: result.ok ? 'Picked up.' : `Cannot pick up: ${result.reason}`, components: [] });
    });
    collector.on('end', async (_c, reason) => {
      if (reason !== 'done') await interaction.editReply({ content: 'Pick-up cancelled (timed out).', components: [] }).catch(() => {});
    });
  },
};

export default pickup;
