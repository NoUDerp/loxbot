import { describe, expect, it } from 'vitest';
import doCommand from './do.js';

describe('/do command shape', () => {
  it('takes up to 500 characters of text (2026-12-17; it was 300)', () => {
    const json = doCommand.data.toJSON() as unknown as { options: { name: string; required?: boolean; max_length?: number }[] };
    expect(json.options).toEqual([expect.objectContaining({ name: 'text', required: true, max_length: 500 })]);
  });
});
