import { REST, Routes } from 'discord.js';
import { env } from './lib/env.js';
import { loadCommands } from './lib/loadCommands.js';
import { loadMenus } from './lib/loadMenus.js';

/**
 * Register slash commands with Discord. If GUILD_ID is set, commands register
 * to that guild instantly (use during development). Otherwise they register
 * globally, which can take up to an hour to propagate.
 */
async function main(): Promise<void> {
  const commands = await loadCommands();
  const menus = await loadMenus();
  const body = [...commands.map((command) => command.data.toJSON()), ...menus.map((menu) => menu.data.toJSON())];

  const rest = new REST().setToken(env.DISCORD_TOKEN);

  if (env.GUILD_ID) {
    await rest.put(
      Routes.applicationGuildCommands(env.CLIENT_ID, env.GUILD_ID),
      { body },
    );
    console.log(
      `✅ Registered ${body.length} command(s) to guild ${env.GUILD_ID}.`,
    );
  } else {
    await rest.put(Routes.applicationCommands(env.CLIENT_ID), { body });
    console.log(`✅ Registered ${body.length} global command(s).`);
  }
}

main().catch((error) => {
  console.error('Failed to deploy commands:', error);
  process.exit(1);
});
