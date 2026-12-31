import { plainName } from '../lib/plainName.js';
import { narrationPayload } from '../discord/aiIdentity.js';
import { summarize } from '../lib/changeSummary.js';
import { SlashCommandBuilder } from 'discord.js';
import { askChoice, askYesNo } from '../discord/reactionPrompt.js';
import { getDb } from '../db/connection.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { getPlayer } from '../db/repositories/players.js';
import { holderContents } from '../world/inventory.js';
import { executeTrade, NOT_TOGETHER, sharedLocation } from '../world/trading.js';
import { currentRoom, notInRoomReason } from '../world/roomPresence.js';
import type { TradeItem } from '../types.js';
import type { Command } from '../types.js';

const trade: Command = {
  actsInWorld: true,
  data: new SlashCommandBuilder().setName('trade').setDescription('Propose a barter to someone here with you.')
    .addUserOption((o) => o.setName('with').setDescription('Who to trade with').setRequired(true))
    .addStringOption((o) => o.setName('want-item').setDescription('Item id you want in return').setRequired(true))
    .addIntegerOption((o) => o.setName('want-qty').setDescription('How many you want').setRequired(true))
    .addIntegerOption((o) => o.setName('offer-qty').setDescription('Quantity to offer (for a stack; default 1)')),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const target = interaction.options.getUser('with', true);
    const wantItem = interaction.options.getString('want-item', true);
    const wantQty = interaction.options.getInteger('want-qty', true);
    const offerQty = interaction.options.getInteger('offer-qty') ?? 1;

    // A room's thread the player can't be in (2026-12-20), as /look.
    const outside = interaction.channelId ? notInRoomReason(db, userId, interaction.channelId) : null;
    if (outside) {
      await interaction.editReply({ content: `${outside} Nothing was done.` });
      return;
    }
    // Its own answers first, as /give (review, 2026-12-20): not "They aren't here with you."
    const player = getPlayer(db, userId);
    if (!player || player.state !== 'active' || !player.current_location_id) {
      await interaction.editReply({ content: 'You must be at a location to trade.' });
      return;
    }
    if (target.id === userId) {
      await interaction.editReply({ content: "You can't trade with yourself." });
      return;
    }
    // The same area too, since 2026-12-20: the question is posted where the command was typed.
    if (!sharedLocation(db, userId, target.id)) {
      await interaction.editReply({ content: NOT_TOGETHER });
      return;
    }
    if (wantQty <= 0 || offerQty <= 0) {
      await interaction.editReply({ content: 'Quantities must be positive.' });
      return;
    }
    if (!getItemDef(db, wantItem)) {
      await interaction.editReply({ content: `No such item "${wantItem}".` });
      return;
    }
    const { stacks, instances } = holderContents(db, { type: 'player', id: userId });
    const options = [
      ...stacks.map((s) => ({ label: `${s.name} (×${s.quantity})`, value: `stack:${s.itemId}` })),
      ...instances.map((i) => ({ label: `${i.name} (unique)`, value: `instance:${i.instanceId}` })),
    ];
    if (options.length === 0) {
      await interaction.editReply({ content: 'You have nothing to offer.' });
      return;
    }
    const offered = await askChoice(interaction, 'Offer what?', options, { private: true });
    if (!offered) {
      await interaction.editReply({ content: 'Trade cancelled (timed out).', components: [] }).catch(() => {});
      return;
    }
    // Again after choosing (review, 2026-12-20): the question would ping them in an area they've left.
    if (!sharedLocation(db, userId, target.id)) {
      await interaction.editReply({ content: NOT_TOGETHER, components: [] });
      return;
    }
    const [kind, ref] = offered.split(':');
    const give: TradeItem = kind === 'instance' ? { kind: 'instance', instanceId: Number(ref) } : { kind: 'stack', itemId: ref, qty: offerQty };
    const want: TradeItem = { kind: 'stack', itemId: wantItem, qty: wantQty };
    const giveLabel = kind === 'instance' ? (getItemDef(db, instances.find((i) => i.instanceId === Number(ref))?.itemId ?? '')?.name ?? 'a unique item') : `${offerQty}× ${getItemDef(db, ref)?.name ?? ref}`;
    const wantLabel = `${wantQty}× ${getItemDef(db, wantItem)?.name ?? wantItem}`;
    await interaction.editReply({ content: 'Proposal sent.', components: [] });

    // Asked in the channel so the target can answer; only their reaction counts.
    const offerer = player.character_name;
    const area = currentRoom(db, userId)?.thread_id ?? null;
    const accepted = await askYesNo(
      interaction,
      `${plainName(offerer)} offers **${plainName(giveLabel)}** for your **${plainName(wantLabel)}**. Accept?`, // names as typed (sixth review)
      { userId: target.id, timeoutMs: 120_000 },
    );
    if (accepted === null) {
      await interaction.editReply({ content: 'The trade offer expired.', components: [] }).catch(() => {});
      return;
    }
    if (!accepted) {
      await interaction.editReply({ content: `${target} declined the trade.`, components: [] });
      return;
    }
    // As /do's trade: stepping in or out since the offer ends it, even if both went together (review, 2026-12-20).
    const moved = (currentRoom(db, userId)?.thread_id ?? null) !== area;
    const result = moved ? { ok: false, reason: "you've moved since the offer." } : executeTrade(db, userId, target.id, [give], [want], Date.now());
    const outcome = result.ok ? `Trade complete: ${interaction.user} ↔ ${target}.` : `Trade failed: ${result.reason}`;
    await interaction.editReply({ content: outcome, components: [] });
    // The target can't see the offerer's private reply, so the result is also posted: a done trade as a card with its
    // icon line, pinging no one (review, 2026-12-28); a failed one as a card too, in the third person, its reason (written
    // to the offerer) only in their private reply (review, 2026-12-30).
    const done: [number, string] = [kind === 'instance' ? 1 : offerQty, giveLabel.replace(/^\d+× /, '')];
    const got: [number, string] = [wantQty, getItemDef(db, wantItem)?.name ?? wantItem];
    const theirs = getPlayer(db, target.id)?.character_name ?? 'Someone';
    const posted = result.ok
      ? narrationPayload(db, outcome, { summary: summarize.trade(offerer, theirs, done, got) })
      : narrationPayload(db, `The trade between ${plainName(offerer)} and ${plainName(theirs)} fell through.`);
    await interaction.followUp(posted).catch(() => {});
  },
};

export default trade;
