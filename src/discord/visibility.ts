import {
  type Client,
  type GuildChannel,
  PermissionFlagsBits,
} from 'discord.js';

function asGuildChannel(channel: unknown): GuildChannel | null {
  const c = channel as GuildChannel | null;
  return c && 'permissionOverwrites' in c ? c : null;
}

export async function hideChannel(channel: GuildChannel): Promise<void> {
  await channel.permissionOverwrites.edit(channel.guild.roles.everyone, {
    ViewChannel: false,
  });
  // Keep the bot's own access to channels it manages, so it doesn't need
  // Administrator to see/post/pin/react in hidden locations. (The @everyone deny
  // above would otherwise hide the channel from the bot too.)
  const botId = channel.client.user?.id;
  if (botId) {
    await channel.permissionOverwrites.edit(botId, { ViewChannel: true }).catch((err) => {
      console.warn(`could not grant bot view on ${channel.id}:`, err);
    });
  }
}

export async function grantRoleView(
  channel: GuildChannel,
  roleId: string,
): Promise<void> {
  await channel.permissionOverwrites.edit(roleId, { ViewChannel: true });
}

/** Visibility functions bound to a live client, shaped for MovementDeps. */
export function makeVisibilityFns(client: Client): {
  grantView: (userId: string, channelId: string) => Promise<void>;
  revokeView: (userId: string, channelId: string) => Promise<void>;
} {
  async function resolve(channelId: string): Promise<GuildChannel | null> {
    const channel = await client.channels.fetch(channelId).catch(() => null);
    return asGuildChannel(channel);
  }
  return {
    async grantView(userId, channelId) {
      const channel = await resolve(channelId);
      await channel?.permissionOverwrites.edit(userId, { ViewChannel: true });
    },
    async revokeView(userId, channelId) {
      const channel = await resolve(channelId);
      await channel?.permissionOverwrites.delete(userId).catch((err) => {
        console.warn(`revokeView failed for user ${userId} on channel ${channelId}:`, err);
      });
    },
  };
}

export { PermissionFlagsBits };
