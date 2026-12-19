import { describe, expect, it } from 'vitest';
import doCommand from './do.js';
import me from './me.js';

/** `/me` is another name for `/do` (2026-12-19). */
describe('/me — the same as /do', () => {
  it('is named me, and its description says it is /do', () => {
    const json = me.data.toJSON();
    expect(json.name).toBe('me');
    expect(json.description).toContain('/do');
    expect(json.description.length).toBeLessThanOrEqual(100);
  });

  it('takes the same text as /do: the same option, optional (2026-12-19), up to 500 characters', () => {
    const rest = (c: typeof me) => ({ ...c.data.toJSON(), name: null, description: null });
    expect(rest(me)).toEqual(rest(doCommand));
    expect(me.data.toJSON().options).toEqual([expect.objectContaining({ name: 'text', required: false, max_length: 500 })]);
  });

  it('runs the same code as /do, with the same reply settings', () => {
    expect(me.execute).toBe(doCommand.execute);
    expect({ ...me, data: null }).toEqual({ ...doCommand, data: null });
  });
});
