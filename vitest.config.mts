import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: './tests/globalSetup.ts',
    // All test files share one temporary database, so they run one after another
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 60000,
  },
});
