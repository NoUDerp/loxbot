import { SlashCommandBuilder } from 'discord.js';
import { askChoice } from '../discord/reactionPrompt.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { holderContents, pickUpInstance, pickUpStack } from '../world/inventory.js';
import type { Command } from '../types.js';

const pickup: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('pickup').setDescription('Pick up an item at your current location.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.editReply({ content: 'You must be at a location to pick up items.' });
      return;
    }
    const { stacks, instances } = holderContents(db, { type: 'location', id: player.current_location_id });
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) {
      await interaction.editReply({ content: 'There is nothing here to pick up.' });
      return;
    }
    const picked = await askChoice(interaction, 'Pick up what?', options);
    if (!picked) {
      await interaction.editReply({ content: 'Pick-up cancelled (timed out).', components: [] }).catch(() => {});
      return;
    }
    const [kind, ref] = picked.split(':');
    const result = kind === 'instance'
      ? pickUpInstance(db, userId, Number(ref), Date.now())
      : pickUpStack(db, userId, ref, 1);
    await interaction.editReply({ content: result.ok ? 'Picked up.' : `Cannot pick up: ${result.reason}`, components: [] });
  },
};

export default pickup;
