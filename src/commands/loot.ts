import { SlashCommandBuilder } from 'discord.js';
import { askAmount } from '../discord/askAmount.js';
import { askChoice } from '../discord/reactionPrompt.js';
import { cantCarryRest, countedItem } from '../lib/amountChoices.js';
import { howManyFit } from '../world/carry.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { listCorpsesAt } from '../db/repositories/corpses.js';
import { corpseContents, lootItem } from '../world/death.js';
import type { Command } from '../types.js';

const loot: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('loot').setDescription('Loot a corpse at your location.')
    .addIntegerOption((o) => o.setName('amount').setDescription('How many (asked if you leave it out)').setMinValue(1)),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.editReply({ content: 'You must be at a location to loot.' });
      return;
    }
    const corpses = listCorpsesAt(db, player.current_location_id);
    if (corpses.length === 0) {
      await interaction.editReply({ content: 'There is nothing to loot here.' });
      return;
    }
    const timedOut = () => interaction.editReply({ content: 'Looting cancelled (timed out).', components: [] }).catch(() => {});
    const corpseId = await askChoice(interaction, 'Loot which remains?', corpses.map((c) => ({
      label: `Remains of ${getPlayer(db, c.owner_id)?.character_name ?? c.owner_id}`,
      value: c.id,
    })));
    if (corpseId === null) { await timedOut(); return; }

    const { stacks, instances } = corpseContents(db, corpseId);
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) { await interaction.editReply({ content: 'That corpse is empty.', components: [] }); return; }
    const picked = await askChoice(interaction, 'Take what?', options);
    if (!picked) { await timedOut(); return; }
    const [kind, ref] = picked.split(':');
    const stack = stacks.find((s) => s.itemId === ref);
    const name = stack?.name ?? instances.find((i) => String(i.instanceId) === ref)?.name ?? 'the item';
    const qty = stack && kind === 'stack' ? await askAmount(interaction, name, stack.quantity, howManyFit(db, userId, ref, stack.quantity)) : 1;
    if (qty === null) { await timedOut(); return; }
    const result = kind === 'instance'
      ? lootItem(db, userId, corpseId, { kind: 'instance', instanceId: Number(ref) }, Date.now())
      : lootItem(db, userId, corpseId, { kind: 'stack', itemId: ref, qty }, Date.now());
    await interaction.editReply({ content: result.ok ? `You take ${countedItem(result.qty ?? 1, name)} from the remains.${cantCarryRest(result.left)}` : `Cannot loot: ${result.reason}`, components: [] });
  },
};

export default loot;
