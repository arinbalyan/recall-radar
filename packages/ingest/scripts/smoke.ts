import { describe, expect, it } from 'vitest';
import { SOURCE_ADAPTERS } from '../src/registry';
import type { FetchContext } from '../src/types';

/**
 * Live smoke run over the real network. Not part of CI: run explicitly with
 * `pnpm --filter @recallradar/ingest smoke`.
 */
const context: FetchContext = {
  fetch,
  now: new Date(),
  userAgent: 'RecallRadar/0.1 (+https://github.com/recallradar/recallradar)',
  timeoutMs: 30_000,
};

describe('live source smoke', () => {
  for (const adapter of SOURCE_ADAPTERS) {
    it(`${adapter.id} fetches and normalizes`, async () => {
      const result = await adapter.fetchDrafts(context);
      console.log(`${adapter.id}: ${result.records.length} records, ${result.errors.length} errors`);
      for (const error of result.errors.slice(0, 3)) console.log(`  - ${error}`);
      expect(result.source).toBe(adapter.id);
      expect(result.fetchedAt).toBeTruthy();
    }, 60_000);
  }
});
