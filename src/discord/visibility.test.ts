import { describe, expect, it, vi } from 'vitest';
import { makeVisibilityFns } from './visibility.js';

function fakeClient(channel: unknown) {
  return {
    channels: { fetch: vi.fn(async () => channel) },
  } as never;
}

describe('makeVisibilityFns', () => {
  it('edits a per-user overwrite when the channel exists', async () => {
    const edit = vi.fn(async () => {});
    const channel = { permissionOverwrites: { edit, delete: vi.fn() } };
    const { grantView } = makeVisibilityFns(fakeClient(channel));
    await grantView('u1', 'c1');
    expect(edit).toHaveBeenCalledWith('u1', { ViewChannel: true });
  });

  it('no-ops when the channel is missing', async () => {
    const { revokeView } = makeVisibilityFns(fakeClient(null));
    await expect(revokeView('u1', 'gone')).resolves.toBeUndefined();
  });
});
