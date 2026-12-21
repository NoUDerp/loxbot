import { SlashCommandBuilder } from 'discord.js';
import { askAmount } from '../discord/askAmount.js';
import { askChoice } from '../discord/reactionPrompt.js';
import { cantCarryRest, countedItem } from '../lib/amountChoices.js';
import { howManyFit, kg, unitWeight } from '../world/carry.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { holderContents, pickUpInstance, pickUpStack, type Taken } from '../world/inventory.js';
import type { Command } from '../types.js';

const pickup: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('pickup').setDescription('Pick up an item at your current location.')
    .addIntegerOption((o) => o.setName('amount').setDescription('How many (asked if you leave it out)').setMinValue(1)),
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
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, description: `${kg(unitWeight(db, s.itemId))}${s.quantity > 1 ? ' each' : ''}`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, description: kg(unitWeight(db, i.itemId)), value: `instance:${i.instanceId}` })),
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
    const stack = stacks.find((s) => s.itemId === ref);
    const name = stack?.name ?? instances.find((i) => String(i.instanceId) === ref)?.name ?? 'the item';
    const qty = stack && kind === 'stack' ? await askAmount(interaction, name, stack.quantity, howManyFit(db, userId, ref, stack.quantity)) : 1;
    if (qty === null) {
      await interaction.editReply({ content: 'Pick-up cancelled (timed out).', components: [] }).catch(() => {});
      return;
    }
    const result: Taken = kind === 'instance' ? pickUpInstance(db, userId, Number(ref), Date.now()) : pickUpStack(db, userId, ref, qty);
    await interaction.editReply({ content: result.ok ? `Picked up ${countedItem(result.qty ?? 1, name)}.${cantCarryRest(result.left)}` : `Cannot pick up: ${result.reason}`, components: [] });
  },
};

export default pickup;
