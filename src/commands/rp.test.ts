import { describe, expect, it } from 'vitest';
import doCommand, { modeFor } from './do.js';
import rp from './rp.js';
import roleplay from './roleplay.js';

/** `/rp` and `/roleplay` (2026-12-19): `/do`'s code, roleplay only. */
describe('/rp and /roleplay', () => {
  it('are named rp and roleplay; their descriptions say roleplay only and point to /do', () => {
    for (const [c, name] of [[rp, 'rp'], [roleplay, 'roleplay']] as const) {
      const json = c.data.toJSON();
      expect(json.name).toBe(name);
      expect(json.description).toMatch(/roleplay/i);
      expect(json.description).toContain('/do');
      expect(json.description.length).toBeLessThanOrEqual(100);
    }
  });

  it('take the same text as /do: optional, up to 500 characters', () => {
    for (const c of [rp, roleplay]) {
      expect(c.data.toJSON().options).toEqual([expect.objectContaining({ name: 'text', required: false, max_length: 500 })]);
    }
  });

  it("run /do's code with /do's reply settings; the command's name sets the mode, so a Try again keeps it", () => {
    for (const c of [rp, roleplay]) {
      expect(c.execute).toBe(doCommand.execute);
      expect({ ...c, data: null }).toEqual({ ...doCommand, data: null });
    }
    expect(modeFor('rp')).toBe('rp');
    expect(modeFor('roleplay')).toBe('rp');
    expect(modeFor('do')).toBe('do');
    expect(modeFor('me')).toBe('do');
  });
});
