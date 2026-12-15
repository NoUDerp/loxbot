import { GatewayIntentBits, Options, type ClientOptions } from 'discord.js';

/**
 * What the bot asks Discord for. Character posts (CHARACTER_POSTS) need the
 * messages players type in game channels: Guild Messages, and the privileged
 * Message Content intent, which must be switched on in the Developer Portal
 * first — asking for it otherwise makes Discord refuse the login.
 */
export function gatewayIntents(characterPosts: boolean): GatewayIntentBits[] {
  const base = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessageReactions];
  return characterPosts ? [...base, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] : base;
}

/**
 * With message events on, discord.js would keep up to 200 messages (with
 * their text) per channel the bot can see, with no sweeping: keep fewer, and
 * not for long. Only the reply line looks messages up, and it fetches what
 * isn't cached.
 */
export function messageCacheOptions(characterPosts: boolean): Pick<ClientOptions, 'makeCache' | 'sweepers'> {
  if (!characterPosts) return {};
  return {
    makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: 50 }),
    sweepers: { ...Options.DefaultSweeperSettings, messages: { interval: 600, lifetime: 1800 } },
  };
}

/** An on/off setting: on only for true, 1, yes or on (any case); anything else — including a compose placeholder — is off. */
export function parseFlag(value: string | undefined): boolean {
  return ['true', '1', 'yes', 'on'].includes(value?.trim().toLowerCase() ?? '');
}
