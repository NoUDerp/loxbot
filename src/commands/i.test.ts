import { describe, expect, it } from 'vitest';
import doCommand from './do.js';
import i from './i.js';

/** `/i` is another name for `/do` (2026-12-21; it was `/me`, 2026-12-19). */
describe('/i — the same as /do', () => {
  it('is named i, and its description says it is /do', () => {
    const json = i.data.toJSON();
    expect(json.name).toBe('i');
    expect(json.description).toContain('/do');
    expect(json.description.length).toBeLessThanOrEqual(100);
  });

  it('takes the same text as /do: the same option, optional (2026-12-19), up to 500 characters', () => {
    const rest = (c: typeof i) => ({ ...c.data.toJSON(), name: null, description: null });
    expect(rest(i)).toEqual(rest(doCommand));
    expect(i.data.toJSON().options).toEqual([expect.objectContaining({ name: 'text', required: false, max_length: 500 })]);
  });

  it('runs the same code as /do, with the same reply settings', () => {
    expect(i.execute).toBe(doCommand.execute);
    expect({ ...i, data: null }).toEqual({ ...doCommand, data: null });
  });
});

describe('/me is gone (2026-12-21)', () => {
  it("no command is named me: Discord's own /me stays the only one", async () => {
    const { loadCommands } = await import('../lib/loadCommands.js');
    const names = (await loadCommands()).map((c) => c.data.name);
    expect(names).toContain('i');
    expect(names).not.toContain('me');
  });
});
