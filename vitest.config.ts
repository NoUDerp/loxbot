import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Tests must never spend money or touch real data: blank out the AI key (dotenv
    // won't overwrite a variable that is already set, even to ''), and make any
    // fetch a test didn't inject fail loudly.
    env: { OPENROUTER_API_KEY: '' },
    setupFiles: ['src/test/noNetwork.ts'],
  },
});
