import { GatewayIntentBits, Options, type ClientOptions } from 'discord.js';

/**
 * What the bot asks Discord for. Guild Messages always (2026-12-19): message
 * deletions and purges arrive only with it, and a deleted narration line must
 * leave the scene so far. It isn't privileged, and without Message Content its
 * messages carry no text. Character posts (CHARACTER_POSTS) also need the text
 * players type in game channels: the privileged Message Content intent, which
 * must be switched on in the Developer Portal first — asking for it otherwise
 * makes Discord refuse the login.
 */
export function gatewayIntents(characterPosts: boolean): GatewayIntentBits[] {
  const base = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessageReactions, GatewayIntentBits.GuildMessages];
  return characterPosts ? [...base, GatewayIntentBits.MessageContent] : base;
}

/** Whether this client gets the text of members' messages: what character posts need. */
export function readsMessages(client: { options: { intents: { has(bit: GatewayIntentBits): boolean } } }): boolean {
  return client.options.intents.has(GatewayIntentBits.MessageContent);
}

/**
 * With message events on — always, since 2026-12-19 — discord.js would keep up
 * to 200 messages (with their text, when it gets it) per channel the bot can
 * see, with no sweeping: keep fewer, and not for long. Only the reply line looks
 * messages up, and it fetches what isn't cached.
 */
export function messageCacheOptions(): Pick<ClientOptions, 'makeCache' | 'sweepers'> {
  return {
    makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: 50 }),
    sweepers: { ...Options.DefaultSweeperSettings, messages: { interval: 600, lifetime: 1800 } },
  };
}

/** An on/off setting: on only for true, 1, yes or on (any case); anything else — including a compose placeholder — is off. */
export function parseFlag(value: string | undefined): boolean {
  return ['true', '1', 'yes', 'on'].includes(value?.trim().toLowerCase() ?? '');
}

/** An on/off setting that is on unless set to false, 0, no or off (any case): blank, unset or anything else is on. */
export function parseFlagDefaultOn(value: string | undefined): boolean {
  return !['false', '0', 'no', 'off'].includes(value?.trim().toLowerCase() ?? '');
}

interface Loginable {
  login(token: string): Promise<unknown>;
  destroy(): unknown;
}

/**
 * Log in, asking for the message intents if `messages`. Discord refuses that
 * login when Message Content isn't switched on in the Developer Portal, and
 * character posts are on by default (2026-12-17), so a refusal must not stop
 * the bot: on any failed login with them, drop that client, build one without
 * them and log in once more. A second failure is thrown, as before.
 */
export async function loginWithFallback<C extends Loginable>(
  messages: boolean,
  build: (messages: boolean) => Promise<C>,
  token: string,
  warn: (message: string, error: unknown) => void = console.warn,
): Promise<{ client: C; messages: boolean }> {
  const client = await build(messages);
  try {
    await client.login(token);
    return { client, messages };
  } catch (error) {
    if (!messages) throw error;
    // Any failure falls back, so the bot always starts; only the advice depends on what Discord said.
    const refused = /disallowed intents/i.test(error instanceof Error ? error.message : String(error));
    warn(
      refused
        ? 'Discord refused the Message Content intent, so character posts are off until a restart. Switch it on '
          + '(Developer Portal → Bot → Privileged Gateway Intents) and restart, or set CHARACTER_POSTS=false to skip this.'
        : 'Login with the message intents failed; logging in once more without them, so character posts are off until a restart. The error:',
      error,
    );
    await Promise.resolve().then(() => client.destroy()).catch(() => {});
    const plain = await build(false);
    await plain.login(token);
    return { client: plain, messages: false };
  }
}
