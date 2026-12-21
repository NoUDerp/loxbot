import { SlashCommandBuilder } from 'discord.js';
import { askChoice } from '../discord/reactionPrompt.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { holderContents } from '../world/inventory.js';
import { attemptSteal, stealItem } from '../world/trading.js';
import { notInRoomReason } from '../world/roomPresence.js';
import { afterCaughtStealing, discordLawSinks } from '../discord/lawEffects.js';
import type { Command } from '../types.js';

const steal: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('steal').setDescription('Attempt to steal from someone here with you.')
    .addUserOption((o) => o.setName('from').setDescription('Who to steal from').setRequired(true)),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const victim = interaction.options.getUser('from', true);
    // A room's thread the player can't be in (2026-12-20), as /look.
    const outside = interaction.channelId ? notInRoomReason(db, userId, interaction.channelId) : null;
    if (outside) {
      await interaction.editReply({ content: `${outside} Nothing was done.` });
      return;
    }
    // Its own answers first, as /give (review, 2026-12-20): not "They aren't here with you."
    const thief = getPlayer(db, userId);
    if (!thief || thief.state !== 'active' || !thief.current_location_id) {
      await interaction.editReply({ content: 'You must be at a location to steal.' });
      return;
    }
    if (victim.id === userId) {
      await interaction.editReply({ content: "You can't steal from yourself." });
      return;
    }
    const outcome = attemptSteal(db, userId, victim.id, Date.now(), Math.random);

    if (outcome.outcome === 'rejected') {
      await interaction.editReply({ content: outcome.reason });
      return;
    }
    if (outcome.outcome === 'empty') {
      await interaction.editReply({ content: 'They have nothing worth taking.' });
      return;
    }
    if (outcome.outcome === 'caught') {
      await interaction.editReply({ content: 'You were caught in the act!' });
      const where = thief.current_location_id;
      if (where) await afterCaughtStealing(db, discordLawSinks(interaction.client, interaction.guild, db), userId, victim.id, where);
      return;
    }

    // success — peek then pick
    const { stacks, instances } = holderContents(db, { type: 'player', id: victim.id });
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) {
      await interaction.editReply({ content: 'Their pockets turned out empty.' });
      return;
    }
    // Private on purpose: asked in the channel, this would announce the theft
    // and list what the victim carries.
    const picked = await askChoice(interaction, `You slip a hand into their belongings — take what?`, options, { private: true });
    if (!picked) {
      await interaction.editReply({ content: 'You think better of it (timed out).', components: [] }).catch(() => {});
      return;
    }
    const [kind, ref] = picked.split(':');
    const result = kind === 'instance'
      ? stealItem(db, userId, victim.id, { kind: 'instance', instanceId: Number(ref) }, Date.now())
      : stealItem(db, userId, victim.id, { kind: 'stack', itemId: ref, qty: 1 }, Date.now());
    const name = kind === 'instance' ? 'the item' : getItemDef(db, ref)?.name ?? ref;
    await interaction.editReply({ content: result.ok ? `You lift ${name}.` : `It slips away: ${result.reason}`, components: [] });
  },
};

export default steal;
