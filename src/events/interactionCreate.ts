import { Events, MessageFlags, type Interaction } from 'discord.js';
import type { BotEvent } from '../lib/loadEvents.js';
import type { BotClient } from '../types.js';
import { getDb } from '../db/connection.js';
import { listSpecies } from '../db/repositories/species.js';
import { getConsumableEffect } from '../db/repositories/mood.js';
import { holderContents } from '../world/inventory.js';
import { BEGIN_BUTTON_ID, runOrientation } from '../discord/orientation.js';
import { languageChoices } from '../discord/languageChoice.js';
import { cargoItemChoices } from '../world/cargo.js';
import { charactersHere } from '../world/look.js';
import { noteWhereActed } from '../world/roomPresence.js';
import { notHereReason } from '../world/notHere.js';
import { handleSeatButton, SEAT_PREFIX } from '../discord/departuresBoard.js';

const interactionCreate: BotEvent = {
  name: Events.InteractionCreate,
  async execute(...args: unknown[]) {
    const interaction = args[0] as Interaction;
    if (interaction.isAutocomplete()) {
      if (interaction.commandName === 'register' && interaction.guildId) {
        const focused = String(interaction.options.getFocused()).toLowerCase();
        const choices = listSpecies(getDb(interaction.guildId))
          .filter((s) => s.includes(focused))
          .slice(0, 25)
          .map((s) => ({ name: s, value: s }));
        await interaction.respond(choices);
      } else if ((interaction.commandName === 'eat' || interaction.commandName === 'drink') && interaction.guildId) {
        const db = getDb(interaction.guildId);
        const focused = String(interaction.options.getFocused()).toLowerCase();
        const choices = holderContents(db, { type: 'player', id: interaction.user.id }).stacks
          .filter((s) => getConsumableEffect(db, s.itemId) !== undefined)
          .filter((s) => s.name.toLowerCase().includes(focused) || s.itemId.toLowerCase().includes(focused))
          .slice(0, 25)
          .map((s) => ({ name: s.name, value: s.itemId }));
        await interaction.respond(choices);
      } else if (interaction.commandName === 'look' && interaction.guildId) {
        // The other characters in your place (2026-12-17).
        // In a private room, those in it (2026-12-20): judged by the channel it's typed in, as the command will be.
        await interaction.respond(charactersHere(getDb(interaction.guildId), interaction.user.id, String(interaction.options.getFocused()), interaction.channelId));
      } else if (interaction.commandName === 'cargo' && interaction.guildId) {
        // What they carry, or what's in their ships (2026-12-21).
        await interaction.respond(cargoItemChoices(getDb(interaction.guildId), interaction.user.id, interaction.options.getSubcommand(), String(interaction.options.getFocused())));
      } else if ((interaction.commandName === 'ai' || interaction.commandName === 'character') && interaction.options.getFocused(true).name === 'language') {
        // The narration language: the fixed list (and, for a player, "server default").
        await interaction.respond(languageChoices(String(interaction.options.getFocused()), { withDefault: interaction.commandName === 'character' }));
      } else {
        await interaction.respond([]);
      }
      return;
    }

    if (interaction.isButton() && interaction.customId === BEGIN_BUTTON_ID && interaction.guildId) {
      await runOrientation(interaction);
      return;
    }

    // A departures board's "Book a seat" (2026-12-17): routed here, so it works after a restart.
    if (interaction.isButton() && interaction.customId.startsWith(SEAT_PREFIX) && interaction.guildId) {
      await handleSeatButton(interaction, getDb(interaction.guildId));
      return;
    }

    if (interaction.isMessageContextMenuCommand()) {
      if (!interaction.guildId) {
        await interaction.reply({ content: 'This only works in a server.', flags: MessageFlags.Ephemeral });
        return;
      }
      const menu = (interaction.client as BotClient).menus?.get(interaction.commandName);
      if (!menu) return;
      if (menu.defer !== false) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      try {
        await menu.execute(interaction);
      } catch (error) {
        console.error(`Error running "${interaction.commandName}":`, error);
        const content = 'Something went wrong with that.';
        if (interaction.deferred && !interaction.replied) await interaction.editReply({ content }).catch(() => {});
        else if (interaction.replied || interaction.deferred) await interaction.followUp({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
        else await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
      return;
    }

    if (!interaction.isChatInputCommand()) return;

    // Every command operates on a guild's world; reject DM usage so commands can
    // safely resolve their guild database via interaction.guildId.
    if (!interaction.guildId) {
      await interaction.reply({ content: 'This command can only be used in a server.', flags: MessageFlags.Ephemeral });
      return;
    }

    const client = interaction.client as BotClient;
    const command = client.commands.get(interaction.commandName);
    if (!command) {
      console.warn(`Received unknown command: ${interaction.commandName}`);
      return;
    }

    // Acting where the character is (2026-12-21): operators see every place's channel, so an action typed in a
    // place (or a thread under it) where their character isn't is refused, privately, before anything runs.
    if (typeof command.actsInWorld === 'function' ? command.actsInWorld(interaction) : command.actsInWorld) {
      let away: string | null = null;
      try {
        const channel = interaction.channel;
        const parentId = channel && 'isThread' in channel && channel.isThread() ? channel.parentId : null;
        away = notHereReason(getDb(interaction.guildId), interaction.user.id, interaction.channelId, parentId);
      } catch (err) {
        console.warn('Could not check where the character is:', err);
      }
      if (away) {
        await interaction.reply({ content: away, flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
    }

    // Where the character is (2026-12-20): a command in a private room's thread puts them in it, one in the place's
    // channel back in the main area, before it runs. Best-effort: never in the way of the command itself.
    try {
      noteWhereActed(getDb(interaction.guildId), interaction.user.id, interaction.channelId, Date.now());
    } catch (err) {
      console.warn('Could not note where a command was used:', err);
    }

    // Acknowledge within Discord's 3-second window BEFORE running the handler,
    // which may make several Discord API calls (channel visibility, role edits,
    // DMs) that can take longer and otherwise expire the interaction token
    // ("Unknown interaction", 10062). Handlers respond via interaction.editReply.
    // Ephemeral by default; a command can opt into a public reply with
    // `ephemeral: false`.
    // A command that opens a form (`defer: false`) answers for itself.
    if (command.defer !== false) {
      await interaction.deferReply(
        command.ephemeral === false ? {} : { flags: MessageFlags.Ephemeral },
      );
    }

    try {
      await command.execute(interaction);
    } catch (error) {
      console.error(`Error running /${interaction.commandName}:`, error);
      const content = 'Something went wrong running that command.';
      // Deferred above (unless `defer: false`): edit that reply. Fall back to
      // followUp if the handler already answered, or reply if nothing has.
      if (interaction.deferred && !interaction.replied) {
        await interaction.editReply({ content }).catch(() => {});
      } else if (interaction.replied || interaction.deferred) {
        await interaction.followUp({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
      } else {
        await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    }
  },
};

export default interactionCreate;
