import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: import.meta.dirname,
  test: {
    projects: [
      { test: { name: 'unit', include: ['test/unit/**/*.spec.ts'] } },
      {
        test: {
          name: 'db',
          include: ['test/db/**/*.spec.ts'],
          fileParallelism: false,
          testTimeout: 20_000,
          hookTimeout: 30_000,
        },
      },
      {
        test: {
          name: 'e2e',
          include: ['test/e2e/**/*.spec.ts'],
          fileParallelism: false,
          testTimeout: 40_000,
          hookTimeout: 50_000,
        },
      },
    ],
  },
});
