import { ActionRowBuilder, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { listCorpsesAt } from '../db/repositories/corpses.js';
import { corpseContents, lootItem } from '../world/death.js';
import type { Command } from '../types.js';

const loot: Command = {
  data: new SlashCommandBuilder().setName('loot').setDescription('Loot a corpse at your location.'),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.reply({ content: 'You must be at a location to loot.', ephemeral: true });
      return;
    }
    const corpses = listCorpsesAt(db, player.current_location_id);
    if (corpses.length === 0) {
      await interaction.reply({ content: 'There is nothing to loot here.', ephemeral: true });
      return;
    }
    const corpseSelect = new StringSelectMenuBuilder().setCustomId('loot:corpse').setPlaceholder('Loot which remains?')
      .addOptions(corpses.slice(0, 25).map((c) => ({ label: `Remains of ${getPlayer(db, c.owner_id)?.character_name ?? c.owner_id}`, value: String(c.id) })));
    await interaction.reply({ content: 'Choose a corpse:', ephemeral: true, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(corpseSelect)] });
    const reply = await interaction.fetchReply();
    const corpsePick = await reply.awaitMessageComponent({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId }).catch(() => null);
    if (!corpsePick) { await interaction.editReply({ content: 'Looting cancelled (timed out).', components: [] }).catch(() => {}); return; }
    await corpsePick.deferUpdate();
    const corpseId = Number(corpsePick.values[0]);

    const { stacks, instances } = corpseContents(db, corpseId);
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) { await interaction.editReply({ content: 'That corpse is empty.', components: [] }); return; }
    const itemSelect = new StringSelectMenuBuilder().setCustomId('loot:item').setPlaceholder('Take what?').addOptions(options.slice(0, 25));
    await interaction.editReply({ content: 'Choose an item to take:', components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(itemSelect)] });
    const itemPick = await reply.awaitMessageComponent({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId }).catch(() => null);
    if (!itemPick) { await interaction.editReply({ content: 'Looting cancelled (timed out).', components: [] }).catch(() => {}); return; }
    await itemPick.deferUpdate();
    const [kind, ref] = itemPick.values[0].split(':');
    const result = kind === 'instance'
      ? lootItem(db, userId, corpseId, { kind: 'instance', instanceId: Number(ref) }, Date.now())
      : lootItem(db, userId, corpseId, { kind: 'stack', itemId: ref, qty: 1 }, Date.now());
    await interaction.editReply({ content: result.ok ? 'You take it from the remains.' : `Cannot loot: ${result.reason}`, components: [] });
  },
};

export default loot;
