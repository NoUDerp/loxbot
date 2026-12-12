import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Tests must never spend money or touch real services: blank out the AI key and
    // the Discord token (dotenv won't overwrite a variable that is already set,
    // even to ''), and make any fetch a test didn't inject fail loudly.
    env: { OPENROUTER_API_KEY: '', DISCORD_TOKEN: '' },
    setupFiles: ['src/test/noNetwork.ts'],
  },
});
