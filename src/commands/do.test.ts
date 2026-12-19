import { describe, expect, it } from 'vitest';
import doCommand from './do.js';

describe('/do command shape', () => {
  it('takes up to 500 characters of text (2026-12-17; it was 300); none gives the guide (2026-12-19)', () => {
    const json = doCommand.data.toJSON() as unknown as { options: { name: string; description: string; required?: boolean; max_length?: number }[] };
    expect(json.options).toEqual([expect.objectContaining({ name: 'text', required: false, max_length: 500 })]);
    expect(json.options[0].description).toMatch(/empty for a guide/);
    expect(json.options[0].description.length).toBeLessThanOrEqual(100);
  });
});
