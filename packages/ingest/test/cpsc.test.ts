import { describe, expect, it } from 'vitest';
import { PRODUCT_CATEGORIES, SEVERITIES } from '@recallradar/core';
import cpscRecalls from '../../../fixtures/cpsc/recalls.json';
import { CPSC_ENDPOINT, cpscAdapter } from '../src/cpsc';
import { context, fakeFetch, jsonResponse, urlOf } from './helpers';

describe('cpsc adapter', () => {
  it('normalizes every captured record', async () => {
    const fetchImpl = fakeFetch(async (input) => {
      expect(urlOf(input)).toBe(CPSC_ENDPOINT);
      return jsonResponse(cpscRecalls);
    });

    const result = await cpscAdapter.fetchDrafts(context(fetchImpl));

    expect(result.source).toBe('cpsc');
    expect(result.records).toHaveLength(cpscRecalls.length);
    expect(result.errors).toEqual([]);
    for (const { draft } of result.records) {
      expect(draft.sourceId).toBeTruthy();
      expect(draft.title).toBeTruthy();
      expect(draft.productName).toBeTruthy();
      expect(draft.sourceUrl).toMatch(/^https?:\/\//);
      expect(SEVERITIES).toContain(draft.severity);
      expect(PRODUCT_CATEGORIES).toContain(draft.category);
      expect(draft.recalledAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Array.isArray(draft.identifiers)).toBe(true);
    }
    expect(
      result.records.some(({ draft }) => draft.identifiers.some((id) => id.kind === 'gtin')),
    ).toBe(true);
    // The raw record keeps fields the draft drops, e.g. CPSC's nested Products.
    const first = result.records[0];
    expect(first?.raw).toHaveProperty('Products');
    expect(first?.raw).not.toEqual(first?.draft);
  });

  it('skips a malformed record with an error instead of throwing', async () => {
    const first = cpscRecalls[0]!;
    const payload = [...cpscRecalls, { ...first, RecallID: '' }];
    const fetchImpl = fakeFetch(async () => jsonResponse(payload));

    const result = await cpscAdapter.fetchDrafts(context(fetchImpl));

    expect(result.records).toHaveLength(cpscRecalls.length);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/cpsc: record 6 skipped/);
  });

  it('reports a source failure without throwing', async () => {
    const fetchImpl = fakeFetch(async () => jsonResponse({ error: 'down' }, 400));

    const result = await cpscAdapter.fetchDrafts(context(fetchImpl));

    expect(result.records).toEqual([]);
    expect(result.errors[0]).toMatch(/cpsc: fetch failed: HTTP 400/);
  });
});
