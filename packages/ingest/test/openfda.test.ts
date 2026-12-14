import { describe, expect, it } from 'vitest';
import devicePayload from '../../../fixtures/openfda/device-enforcement.json';
import drugPayload from '../../../fixtures/openfda/drug-enforcement.json';
import foodPayload from '../../../fixtures/openfda/food-enforcement.json';
import { OPENFDA_ENDPOINTS, openFdaAdapter } from '../src/openfda';
import { context, fakeFetch, jsonResponse, urlOf } from './helpers';

function routedFetch(requested: string[] = []) {
  return fakeFetch(async (input) => {
    const url = urlOf(input);
    requested.push(url);
    if (url.includes('/food/')) return jsonResponse(foodPayload);
    if (url.includes('/drug/')) return jsonResponse(drugPayload);
    if (url.includes('/device/')) return jsonResponse(devicePayload);
    return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
  });
}

describe('openfda adapter', () => {
  it('covers food, drug and device with the matching category', async () => {
    const result = await openFdaAdapter.fetchDrafts(context(routedFetch()));

    expect(result.source).toBe('openfda');
    expect(result.errors).toEqual([]);
    expect(result.records).toHaveLength(15);
    expect(new Set(result.records.map(({ draft }) => draft.category))).toEqual(
      new Set(['food', 'drug', 'medical-device']),
    );
    for (const { draft } of result.records) {
      expect(draft.sourceId).toBeTruthy();
      expect(draft.title).toBeTruthy();
      expect(draft.productName).toBeTruthy();
      expect(draft.sourceUrl).toContain('api.fda.gov');
      expect(draft.recalledAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    // The raw record keeps fields the draft drops, e.g. the FDA classification.
    expect(result.records[0]?.raw).toHaveProperty('classification');
    expect(result.records[0]?.raw).not.toEqual(result.records[0]?.draft);
  });

  it('uses the anonymous endpoint when no API key is configured', async () => {
    const requested: string[] = [];
    await openFdaAdapter.fetchDrafts(context(routedFetch(requested)));

    expect(requested).toHaveLength(OPENFDA_ENDPOINTS.length);
    for (const url of requested) {
      expect(new URL(url).searchParams.has('api_key')).toBe(false);
    }
  });

  it('appends the optional API key to every endpoint', async () => {
    const requested: string[] = [];
    await openFdaAdapter.fetchDrafts(
      context(routedFetch(requested), { openFdaApiKey: 'test-key' }),
    );

    expect(requested).toHaveLength(OPENFDA_ENDPOINTS.length);
    for (const url of requested) {
      expect(new URL(url).searchParams.get('api_key')).toBe('test-key');
    }
  });

  it('skips a malformed record and keeps the other endpoints', async () => {
    const fetchImpl = fakeFetch(async (input) => {
      const url = urlOf(input);
      if (url.includes('/food/')) {
        return jsonResponse({ ...foodPayload, results: [...foodPayload.results, { status: 'x' }] });
      }
      if (url.includes('/drug/')) return jsonResponse(drugPayload);
      return jsonResponse(devicePayload);
    });

    const result = await openFdaAdapter.fetchDrafts(context(fetchImpl));

    expect(result.records).toHaveLength(15);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/openfda food: record 6 skipped/);
  });

  it('reports one endpoint failure but still ingests the others', async () => {
    const fetchImpl = fakeFetch(async (input) => {
      const url = urlOf(input);
      if (url.includes('/drug/')) return jsonResponse({ error: 'down' }, 400);
      if (url.includes('/food/')) return jsonResponse(foodPayload);
      return jsonResponse(devicePayload);
    });

    const result = await openFdaAdapter.fetchDrafts(context(fetchImpl));

    expect(result.records).toHaveLength(10);
    expect(result.errors[0]).toMatch(/openfda drug: fetch failed: HTTP 400/);
  });
});
