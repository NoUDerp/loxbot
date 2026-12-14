import { GatewayIntentBits } from 'discord.js';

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

/** An on/off setting: on only for true, 1, yes or on (any case); anything else — including a compose placeholder — is off. */
export function parseFlag(value: string | undefined): boolean {
  return ['true', '1', 'yes', 'on'].includes(value?.trim().toLowerCase() ?? '');
}
