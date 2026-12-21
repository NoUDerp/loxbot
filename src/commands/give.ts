import { SlashCommandBuilder } from 'discord.js';
import { askChoice, askYesNo } from '../discord/reactionPrompt.js';
import { creditGiftLine, itemGiftLine, postGift } from '../discord/giftPost.js';
import { getDb } from '../db/connection.js';
import { getBalance, getPlayer } from '../db/repositories/players.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { holderContents } from '../world/inventory.js';
import { confirmCreditGift, creditGiftProblem, giveCredits, giveOne, NOT_TOGETHER, sharedLocation } from '../world/trading.js';
import { areaChannel, notInRoomReason } from '../world/roomPresence.js';
import type { Command, Db } from '../types.js';

const give: Command = {
  data: new SlashCommandBuilder().setName('give').setDescription('Give an item or credits to someone here with you.')
    .addUserOption((o) => o.setName('to').setDescription('Who to give to').setRequired(true))
    .addIntegerOption((o) => o.setName('credits').setDescription('Give this many credits instead of an item').setMinValue(1)),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const target = interaction.options.getUser('to', true);
    // A room's thread the player can't be in (2026-12-20), as /look.
    const outside = interaction.channelId ? notInRoomReason(db, userId, interaction.channelId) : null;
    if (outside) {
      await interaction.editReply({ content: `${outside} Nothing was done.` });
      return;
    }
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.editReply({ content: 'You must be at a location to give items.' });
      return;
    }
    if (target.id === userId) {
      await interaction.editReply({ content: "You can't give to yourself." });
      return;
    }
    // Only someone in the same area: the same private room, or both out in the main area (2026-12-20).
    if (!sharedLocation(db, userId, target.id)) {
      await interaction.editReply({ content: NOT_TOGETHER });
      return;
    }
    // Credits (2026-12-20): asked 👍 privately with the exact amount, given by the shared rule (checked again as
    // it runs), then narrated where they are without the amount, pinging the recipient (2026-12-21).
    const credits = interaction.options.getInteger('credits');
    if (credits !== null) {
      const problem = creditGiftProblem(db, userId, target.id, credits);
      if (problem) {
        await interaction.editReply({ content: problem });
        return;
      }
      const name = getPlayer(db, target.id)?.character_name ?? target.username;
      const yes = await askYesNo(interaction, confirmCreditGift(name, target.id, credits, getBalance(db, userId)), { private: true });
      if (yes !== true) {
        await interaction.editReply({ content: yes === null ? 'Give cancelled (timed out).' : 'Give cancelled.', components: [] }).catch(() => {});
        return;
      }
      const r = giveCredits(db, userId, target.id, credits, Date.now());
      // Where they both are now, read before any await (review): the room's thread in a room, else the place.
      const where = r.ok ? seenAt(db, userId) : null;
      await interaction.editReply({ content: r.ok ? `You give ${credits} credits to ${target}.` : `Cannot give: ${r.reason}`, components: [] });
      if (where) await postGift(interaction.client, db, { ...where.at, line: creditGiftLine(where.giver, name), keep: [where.giver, name], actorId: userId, recipientId: target.id });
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
    // What it was, by its own name (a unique item's too), for the reply and the line (2026-12-21).
    const what = kind === 'instance' ? instances.find((i) => String(i.instanceId) === ref)?.name : stacks.find((s) => s.itemId === ref)?.name;
    // Seen by others (2026-12-21): narrated where they are, pinging the recipient. Read before any await.
    const where = result.ok ? seenAt(db, userId) : null;
    const name = what ?? (kind === 'instance' ? 'the item' : getItemDef(db, ref)?.name ?? ref);
    await interaction.editReply({ content: result.ok ? `You give ${name} to ${target}.` : `Cannot give: ${result.reason}`, components: [] });
    if (where) await postGift(interaction.client, db, { ...where.at, line: itemGiftLine(where.giver, name, targetName), keep: [where.giver, name, targetName], actorId: userId, recipientId: target.id });
  },
};

/** Where the giver is seen giving, and by what name: the room's thread in a room, else the place's channel. */
function seenAt(db: Db, userId: string): { at: { channelId: string; locationId: string }; giver: string } | null {
  const p = getPlayer(db, userId);
  const channelId = areaChannel(db, userId);
  return p?.current_location_id && channelId ? { at: { channelId, locationId: p.current_location_id }, giver: p.character_name } : null;
}

export default give;
