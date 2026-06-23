// src/discord/wantedRole.ts
import type { Client, Guild } from 'discord.js';
import type { Db } from '../types.js';
import { getWantedRoleId } from '../db/repositories/config.js';
import { listWanted } from '../db/repositories/wanted.js';
import { sweepExpiredWanted } from '../world/law.js';

export function wantedRoleActions(
  currentlyWanted: Set<string>, membersWithRole: Set<string>,
): { toAdd: string[]; toRemove: string[] } {
  const toAdd = [...currentlyWanted].filter((id) => !membersWithRole.has(id));
  const toRemove = [...membersWithRole].filter((id) => !currentlyWanted.has(id));
  return { toAdd, toRemove };
}

export async function setMemberWantedRole(guild: Guild, db: Db, userId: string, wanted: boolean): Promise<void> {
  const roleId = getWantedRoleId(db);
  if (!roleId) return;
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return;
  try {
    if (wanted) await member.roles.add(roleId);
    else await member.roles.remove(roleId);
  } catch (err) {
    console.warn(`wanted role ${wanted ? 'add' : 'remove'} failed for ${userId}:`, err);
  }
}

export async function reconcileWantedRoles(client: Client, db: Db, now: number): Promise<void> {
  const roleId = getWantedRoleId(db);
  if (!roleId) return;
  const wantedIds = new Set(listWanted(db, now).map((w) => w.user_id));
  for (const guild of client.guilds.cache.values()) {
    const role = guild.roles.cache.get(roleId);
    if (!role) continue;
    await guild.members.fetch().catch(() => null);
    const membersWithRole = new Set(role.members.keys());
    const { toAdd, toRemove } = wantedRoleActions(wantedIds, membersWithRole);
    for (const id of toAdd) await setMemberWantedRole(guild, db, id, true);
    for (const id of toRemove) await setMemberWantedRole(guild, db, id, false);
  }
}

export async function applyWantedRoleSweep(client: Client, db: Db, now: number): Promise<void> {
  const expired = sweepExpiredWanted(db, now);
  const roleId = getWantedRoleId(db);
  if (!roleId || expired.length === 0) return;
  for (const guild of client.guilds.cache.values()) {
    if (!guild.roles.cache.get(roleId)) continue;
    for (const id of expired) await setMemberWantedRole(guild, db, id, false);
  }
}
