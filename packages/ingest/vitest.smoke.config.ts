import { defineConfig } from 'vitest/config';

/** Live-network smoke run; never part of CI. */
export default defineConfig({
  test: {
    include: ['scripts/smoke.ts'],
    reporters: ['verbose'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
