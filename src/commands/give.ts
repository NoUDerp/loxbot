import { SlashCommandBuilder } from 'discord.js';
import { askChoice } from '../discord/reactionPrompt.js';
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
      await interaction.editReply({ content: 'You must be at a location to give items.' });
      return;
    }
    if (target.id === userId) {
      await interaction.editReply({ content: "You can't give to yourself." });
      return;
    }
    const { stacks, instances } = holderContents(db, { type: 'player', id: userId });
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) {
      await interaction.editReply({ content: 'You have nothing to give.' });
      return;
    }
    const targetName = getPlayer(db, target.id)?.character_name ?? target.username;
    const picked = await askChoice(interaction, `Give what to ${targetName}?`, options, { private: true });
    if (!picked) {
      await interaction.editReply({ content: 'Give cancelled (timed out).', components: [] }).catch(() => {});
      return;
    }
    const [kind, ref] = picked.split(':');
    const result = kind === 'instance'
      ? giveOne(db, userId, target.id, { kind: 'instance', instanceId: Number(ref) }, Date.now())
      : giveOne(db, userId, target.id, { kind: 'stack', itemId: ref, qty: 1 }, Date.now());
    const name = kind === 'instance' ? 'the item' : getItemDef(db, ref)?.name ?? ref;
    await interaction.editReply({ content: result.ok ? `You give ${name} to ${target}.` : `Cannot give: ${result.reason}`, components: [] });
  },
};

export default give;
