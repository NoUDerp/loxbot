import { Events, type Interaction } from 'discord.js';
import type { BotEvent } from '../lib/loadEvents.js';
import type { BotClient } from '../types.js';
import { getDb } from '../db/connection.js';
import { listSpecies } from '../db/repositories/species.js';

const interactionCreate: BotEvent = {
  name: Events.InteractionCreate,
  async execute(...args: unknown[]) {
    const interaction = args[0] as Interaction;
    if (interaction.isAutocomplete()) {
      if (interaction.commandName === 'register') {
        const focused = String(interaction.options.getFocused()).toLowerCase();
        const choices = listSpecies(getDb())
          .filter((s) => s.includes(focused))
          .slice(0, 25)
          .map((s) => ({ name: s, value: s }));
        await interaction.respond(choices);
      }
      return;
    }

    if (!interaction.isChatInputCommand()) return;

    const client = interaction.client as BotClient;
    const command = client.commands.get(interaction.commandName);
    if (!command) {
      console.warn(`Received unknown command: ${interaction.commandName}`);
      return;
    }

    try {
      await command.execute(interaction);
    } catch (error) {
      console.error(`Error running /${interaction.commandName}:`, error);
      const reply = {
        content: 'Something went wrong running that command.',
        ephemeral: true,
      };
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(reply);
      } else {
        await interaction.reply(reply);
      }
    }
  },
};

export default interactionCreate;
