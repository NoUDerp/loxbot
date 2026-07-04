import type { GuildMember } from 'discord.js';

/**
 * Best-effort: set a member's server nickname to their character name. Fails
 * silently if the bot lacks Manage Nicknames, is below the member in the role
 * hierarchy, or the member is the guild owner (Discord forbids renaming the
 * owner). Registration must never fail because a nickname could not be set.
 */
export async function setCharacterNickname(member: GuildMember, name: string): Promise<void> {
  // Discord caps nicknames at 32 chars.
  const nick = name.slice(0, 32);
  await member.setNickname(nick).catch((err) => {
    console.warn(`Could not set nickname for ${member.id}: ${err instanceof Error ? err.message : err}`);
  });
}
