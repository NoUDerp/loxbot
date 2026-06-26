import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, SlashCommandBuilder, StringSelectMenuBuilder } from 'discord.js';
import { getDb } from '../db/connection.js';
import { getItemDef } from '../db/repositories/itemDefs.js';
import { holderContents } from '../world/inventory.js';
import { executeTrade, sharedLocation } from '../world/trading.js';
import type { TradeItem } from '../types.js';
import type { Command } from '../types.js';

const trade: Command = {
  data: new SlashCommandBuilder().setName('trade').setDescription('Propose a barter to someone at your location.')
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

    if (!sharedLocation(db, userId, target.id)) {
      await interaction.editReply({ content: 'You must both be active and at the same location.' });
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
    const select = new StringSelectMenuBuilder().setCustomId('trade:offer').setPlaceholder('Offer what?').addOptions(options.slice(0, 25));
    await interaction.editReply({ content: 'Choose the item you offer:', components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] });
    const reply = await interaction.fetchReply();
    const offer = await reply.awaitMessageComponent({ componentType: ComponentType.StringSelect, time: 60_000, filter: (i) => i.user.id === userId }).catch(() => null);
    if (!offer) {
      await interaction.editReply({ content: 'Trade cancelled (timed out).', components: [] }).catch(() => {});
      return;
    }
    await offer.deferUpdate();
    const [kind, ref] = offer.values[0].split(':');
    const give: TradeItem = kind === 'instance' ? { kind: 'instance', instanceId: Number(ref) } : { kind: 'stack', itemId: ref, qty: offerQty };
    const want: TradeItem = { kind: 'stack', itemId: wantItem, qty: wantQty };
    const giveLabel = kind === 'instance' ? (getItemDef(db, instances.find((i) => i.instanceId === Number(ref))?.itemId ?? '')?.name ?? 'a unique item') : `${offerQty}× ${getItemDef(db, ref)?.name ?? ref}`;
    const wantLabel = `${wantQty}× ${getItemDef(db, wantItem)?.name ?? wantItem}`;
    await interaction.editReply({ content: 'Proposal sent.', components: [] });

    const accept = new ButtonBuilder().setCustomId('trade:accept').setLabel('Accept').setStyle(ButtonStyle.Success);
    const decline = new ButtonBuilder().setCustomId('trade:decline').setLabel('Decline').setStyle(ButtonStyle.Danger);
    // Public (followUp's default) so the target can see and click the buttons —
    // the command's own deferred reply is ephemeral to the initiator.
    const proposal = await interaction.followUp({
      content: `${target}, ${interaction.user} offers **${giveLabel}** for your **${wantLabel}**. Accept?`,
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(accept, decline)],
    });
    const decision = await proposal.awaitMessageComponent({ componentType: ComponentType.Button, time: 120_000, filter: (i) => i.user.id === target.id }).catch(() => null);
    if (!decision) {
      await proposal.edit({ content: 'The trade offer expired.', components: [] }).catch(() => {});
      return;
    }
    if (decision.customId === 'trade:decline') {
      await decision.update({ content: `${target} declined the trade.`, components: [] });
      return;
    }
    const result = executeTrade(db, userId, target.id, [give], [want], Date.now());
    await decision.update({ content: result.ok ? `Trade complete: ${interaction.user} ↔ ${target}.` : `Trade failed: ${result.reason}`, components: [] });
  },
};

export default trade;
