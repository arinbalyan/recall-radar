import { mergeConfig } from 'vitest/config';
import base from '@recallradar/config/vitest';

export default mergeConfig(base, {
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
  },
});
