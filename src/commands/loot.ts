import { SlashCommandBuilder } from 'discord.js';
import { askChoice } from '../discord/reactionPrompt.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { listCorpsesAt } from '../db/repositories/corpses.js';
import { corpseContents, lootItem } from '../world/death.js';
import type { Command } from '../types.js';

const loot: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('loot').setDescription('Loot a corpse at your location.'),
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
    const result = kind === 'instance'
      ? lootItem(db, userId, corpseId, { kind: 'instance', instanceId: Number(ref) }, Date.now())
      : lootItem(db, userId, corpseId, { kind: 'stack', itemId: ref, qty: 1 }, Date.now());
    await interaction.editReply({ content: result.ok ? 'You take it from the remains.' : `Cannot loot: ${result.reason}`, components: [] });
  },
};

export default loot;
