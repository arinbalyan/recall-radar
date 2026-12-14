import { describe, expect, it } from 'vitest';
import { PRODUCT_CATEGORIES, SEVERITIES } from '@recallradar/core';
import opssAtom from '../../../fixtures/uk-opss/product-safety-alerts.atom?raw';
import { UK_OPSS_ENDPOINT, ukOpssAdapter } from '../src/uk-opss';
import { context, fakeFetch, textResponse, urlOf } from './helpers';

describe('uk-opss adapter', () => {
  it('normalizes Atom entries', async () => {
    const fetchImpl = fakeFetch(async (input) => {
      expect(urlOf(input)).toBe(UK_OPSS_ENDPOINT);
      return textResponse(opssAtom);
    });

    const result = await ukOpssAdapter.fetchDrafts(context(fetchImpl));

    expect(result.source).toBe('uk-opss');
    expect(result.errors).toEqual([]);
    expect(result.records).toHaveLength(5);
    for (const { draft } of result.records) {
      expect(draft.sourceId).toBeTruthy();
      expect(draft.title).toBeTruthy();
      expect(draft.productName).toBeTruthy();
      expect(draft.sourceUrl).toMatch(/^https:\/\/www\.gov\.uk\//);
      expect(draft.recalledAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(SEVERITIES).toContain(draft.severity);
      expect(PRODUCT_CATEGORIES).toContain(draft.category);
    }
    // The raw node is the parsed Atom entry, keeping fields the draft drops.
    expect(result.records[0]?.raw).toHaveProperty('link');
    expect(result.records[0]?.raw).not.toEqual(result.records[0]?.draft);
  });

  it('skips a malformed entry and keeps the rest', async () => {
    const malformed = opssAtom.replace(
      '</feed>',
      '<entry><id></id><title></title><updated>2026-12-11T00:00:00Z</updated></entry></feed>',
    );
    const fetchImpl = fakeFetch(async () => textResponse(malformed));

    const result = await ukOpssAdapter.fetchDrafts(context(fetchImpl));

    expect(result.records).toHaveLength(5);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/uk-opss: entry 6 skipped/);
  });

  it('reports a feed failure without throwing', async () => {
    const fetchImpl = fakeFetch(async () => textResponse('down', 400));

    const result = await ukOpssAdapter.fetchDrafts(context(fetchImpl));

    expect(result.records).toEqual([]);
    expect(result.errors[0]).toMatch(/uk-opss: fetch failed: HTTP 400/);
  });
});
