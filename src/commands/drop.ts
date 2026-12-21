import { SlashCommandBuilder } from 'discord.js';
import { askAmount } from '../discord/askAmount.js';
import { askChoice } from '../discord/reactionPrompt.js';
import { countedItem } from '../lib/amountChoices.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { dropInstance, dropStack, holderContents } from '../world/inventory.js';
import type { Command } from '../types.js';

const drop: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('drop').setDescription('Drop an item at your current location.')
    .addIntegerOption((o) => o.setName('amount').setDescription('How many (asked if you leave it out)').setMinValue(1)),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.editReply({ content: 'You must be at a location to drop items.' });
      return;
    }
    const { stacks, instances } = holderContents(db, { type: 'player', id: userId });
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) {
      await interaction.editReply({ content: 'You have nothing to drop.' });
      return;
    }
    const picked = await askChoice(interaction, 'Drop what?', options, { private: true });
    if (!picked) {
      await interaction.editReply({ content: 'Drop cancelled (timed out).', components: [] }).catch(() => {});
      return;
    }
    const [kind, ref] = picked.split(':');
    const stack = stacks.find((s) => s.itemId === ref);
    const name = stack?.name ?? instances.find((i) => String(i.instanceId) === ref)?.name ?? 'the item';
    const qty = kind === 'stack' ? await askAmount(interaction, name, stack?.quantity ?? 1) : 1;
    if (qty === null) {
      await interaction.editReply({ content: 'Drop cancelled (timed out).', components: [] }).catch(() => {});
      return;
    }
    const result = kind === 'instance' ? dropInstance(db, userId, Number(ref), Date.now()) : dropStack(db, userId, ref, qty);
    await interaction.editReply({ content: result.ok ? `Dropped ${countedItem(qty, name)}.` : `Cannot drop: ${result.reason}`, components: [] });
  },
};

export default drop;
