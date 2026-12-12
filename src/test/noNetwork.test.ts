import { describe, expect, it } from 'vitest';

describe('test sandbox', () => {
  it('has no AI key, even when .env holds a real one', async () => {
    await import('dotenv/config');
    expect(process.env.OPENROUTER_API_KEY).toBe('');
    expect(process.env.DISCORD_TOKEN).toBe('');
  });

  it('refuses network access through the global fetch', async () => {
    await expect(fetch('https://openrouter.ai/api/v1/models')).rejects.toThrow(/disabled in tests/);
  });
});
