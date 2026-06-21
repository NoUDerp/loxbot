import {
  type Client,
  type GuildBasedChannel,
  PermissionFlagsBits,
} from 'discord.js';

function asGuildChannel(channel: unknown): GuildBasedChannel | null {
  const c = channel as GuildBasedChannel | null;
  return c && 'permissionOverwrites' in c ? c : null;
}

export async function hideChannel(channel: GuildBasedChannel): Promise<void> {
  await channel.permissionOverwrites.edit(channel.guild.roles.everyone, {
    ViewChannel: false,
  });
}

export async function grantRoleView(
  channel: GuildBasedChannel,
  roleId: string,
): Promise<void> {
  await channel.permissionOverwrites.edit(roleId, { ViewChannel: true });
}

/** Visibility functions bound to a live client, shaped for MovementDeps. */
export function makeVisibilityFns(client: Client): {
  grantView: (userId: string, channelId: string) => Promise<void>;
  revokeView: (userId: string, channelId: string) => Promise<void>;
} {
  async function resolve(channelId: string): Promise<GuildBasedChannel | null> {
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
      await channel?.permissionOverwrites.delete(userId).catch(() => {});
    },
  };
}

export { PermissionFlagsBits };
