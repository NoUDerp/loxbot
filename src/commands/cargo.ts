import { SlashCommandBuilder } from 'discord.js';
import { askAmount } from '../discord/askAmount.js';
import { askChoice } from '../discord/reactionPrompt.js';
import { getDb } from '../db/connection.js';
import { getPlayer } from '../db/repositories/players.js';
import { cargoItems, cargoProblem, cargoShips, moveCargo, SHIP_IN_SHIP, type CargoItem, type CargoShip } from '../world/cargo.js';
import { carryLimit, fitting, kg, kgOf, unitWeight, weightOf } from '../world/carry.js';
import { holderContents, holdOf } from '../world/inventory.js';
import { cargoText, movedText } from '../world/playerInfo.js';
import type { Command, TradeItem } from '../types.js';

/**
 * A ship's hold (2026-12-21): load it, unload it, see what's in it. Every question is asked on the private reply: they
 * show what the player carries and what their ship holds.
 */
const PRIVATE = { private: true };

const cargo: Command = {
  // Looking works from anywhere; moving things is done where the character is.
  actsInWorld: (interaction) => interaction.options.getSubcommand() !== 'view',
  data: new SlashCommandBuilder().setName('cargo').setDescription("Your ship's hold: load it, unload it, or see what's in it.")
    .addSubcommand((s) => s.setName('load').setDescription('Move things from your pack into your ship (at any starport).')
      .addStringOption((o) => o.setName('item').setDescription('What (asked if you leave it out)').setAutocomplete(true))
      .addIntegerOption((o) => o.setName('amount').setDescription('How many (asked if you leave it out)').setMinValue(1)))
    .addSubcommand((s) => s.setName('unload').setDescription('Move things from your ship into your pack (at any starport).')
      .addStringOption((o) => o.setName('item').setDescription('What (asked if you leave it out)').setAutocomplete(true))
      .addIntegerOption((o) => o.setName('amount').setDescription('How many (asked if you leave it out)').setMinValue(1)))
    .addSubcommand((s) => s.setName('view').setDescription("See what's in your ships, from anywhere.")),
  async execute(interaction) {
    const db = getDb(interaction.guildId!);
    const userId = interaction.user.id;
    const reply = async (content: string) => { await interaction.editReply({ content, components: [] }); };
    const sub = interaction.options.getSubcommand();
    if (sub === 'view') return reply(cargoText(db, userId));

    const dir = sub === 'load' ? 'load' as const : 'unload' as const;
    const load = dir === 'load';
    const ships = cargoShips(db, userId);
    if (getPlayer(db, userId)?.state !== 'active') return reply('You need to /register a character first.');
    if (ships.length === 0) return reply('You do not own a ship.');
    const problem = cargoProblem(db, userId);
    if (problem) return reply(problem);
    const timedOut = () => reply(`${load ? 'Loading' : 'Unloading'} cancelled (timed out).`).catch(() => {});

    // What there is to move, by ship; loading, it's the same pack for each.
    const named = interaction.options.getString('item')?.trim();
    const pack = { type: 'player', id: userId } as const;
    const all = (ship: CargoShip) => cargoItems(db, load ? pack : holdOf(ship.instanceId));
    // A suggestion they picked is that very item; anything typed by hand is a name, in any case.
    const exact = ships.some((s) => all(s).some((i) => i.value === named));
    const same = (name: string) => name.toLowerCase() === named?.toLowerCase();
    const contents = (ship: CargoShip) => all(ship).filter((i: CargoItem) => !named || (exact ? i.value === named : same(i.name)));
    const able = ships.filter((s) => contents(s).length > 0);
    if (able.length === 0) {
      if (load && named && [...holderContents(db, pack).stacks, ...holderContents(db, pack).instances].some((i) => same(i.name))) return reply(SHIP_IN_SHIP); // all they carry but ships is cargo
      if (named) return reply(load ? "You don't have that with you." : "That isn't in the hold.");
      return reply(load ? 'You have nothing to load.' : 'Nothing is in the hold.');
    }
    let ship = able[0];
    if (able.length > 1) {
      const picked = await askChoice(interaction, 'Which ship?', able.map((s) => ({ label: s.label, description: kgOf(weightOf(db, holdOf(s.instanceId)), s.holdG), value: s })), PRIVATE);
      if (!picked) { await timedOut(); return; }
      ship = picked;
    }

    const items = contents(ship);
    let item = named ? items[0] : null;
    if (!item) {
      const everything = { label: 'Everything', description: load ? 'As much as fits' : 'As much as you can carry', value: 'everything' };
      const picked = await askChoice(interaction, `${load ? 'Load' : 'Unload'} what?`, [
        ...(interaction.options.getInteger('amount') === null ? [everything] : []), // so many of everything means nothing
        ...items.map((i) => ({ label: i.label, description: kg(unitWeight(db, i.itemId) * i.have), value: i.value })),
      ], PRIVATE);
      if (!picked) { await timedOut(); return; }
      item = items.find((i) => i.value === picked) ?? null;
    }

    let what: TradeItem | 'everything' = item?.ref ?? 'everything';
    if (item && what !== 'everything' && what.kind === 'stack') {
      const room = load ? ship.holdG - weightOf(db, holdOf(ship.instanceId)) : carryLimit(db, userId) - weightOf(db, pack);
      const qty = await askAmount(interaction, item.name, item.have, fitting(room, unitWeight(db, item.itemId), item.have), load ? 'fit' : undefined);
      if (qty === null) { await timedOut(); return; }
      what = { ...what, qty };
    }
    // Checked again inside: the questions may have taken a while.
    const result = moveCargo(db, userId, ship.instanceId, dir, what, Date.now());
    await reply(result.ok ? movedText(dir, ship.label, result) : `Cannot ${dir}: ${result.reason}`);
  },
};

export default cargo;
