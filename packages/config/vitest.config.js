import { defineConfig } from 'vitest/config';

/** Shared Vitest preset. Packages merge their own environment and setup over this. */
export default defineConfig({
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}'],
    passWithNoTests: true,
    restoreMocks: true,
    clearMocks: true,
  },
});
