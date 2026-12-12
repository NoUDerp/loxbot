import type { Client } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { addRoomMember, removeRoomMember } from './roomThreads.js';

/** A fake thread that records calls, and refuses member changes while archived (as Discord does). */
function fakeThread(archived: boolean) {
  const log: string[] = [];
  const thread = {
    archived,
    isThread: () => true,
    async setArchived(v: boolean) { thread.archived = v; log.push(`archived=${v}`); },
    members: {
      async add(u: string) { if (thread.archived) throw new Error('archived'); log.push(`add ${u}`); },
      async remove(u: string) { if (thread.archived) throw new Error('archived'); log.push(`remove ${u}`); },
    },
  };
  const client = { channels: { fetch: async () => thread } } as unknown as Client;
  return { thread, log, client };
}

describe('room thread membership', () => {
  it('removes a member from an archived thread, then re-archives it', async () => {
    const { client, log, thread } = fakeThread(true);
    await removeRoomMember(client, 't1', 'u1');
    expect(log).toEqual(['archived=false', 'remove u1', 'archived=true']);
    expect(thread.archived).toBe(true);
  });

  it('leaves an active thread active when removing', async () => {
    const { client, log } = fakeThread(false);
    await removeRoomMember(client, 't1', 'u1');
    expect(log).toEqual(['remove u1']);
  });

  it('reopens an archived thread to add a member and leaves it open', async () => {
    const { client, log, thread } = fakeThread(true);
    await addRoomMember(client, 't1', 'u1');
    expect(log).toEqual(['archived=false', 'add u1']);
    expect(thread.archived).toBe(false);
  });

  it('does nothing when the thread is gone', async () => {
    const client = { channels: { fetch: async () => null } } as unknown as Client;
    await expect(removeRoomMember(client, 't1', 'u1')).resolves.toBeUndefined();
  });
});
