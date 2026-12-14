import { describe, expect, it } from 'vitest';
import recallsPayload from '../../../fixtures/nhtsa/recalls-by-vehicle.json';
import vinPayload from '../../../fixtures/nhtsa/vin-decode.json';
import { createNhtsaAdapter, decodeVin } from '../src/nhtsa';
import { context, fakeFetch, jsonResponse, urlOf } from './helpers';

const adapter = createNhtsaAdapter({ make: 'honda', model: 'accord', modelYear: 2020 });

function routedFetch(recalls: unknown = recallsPayload) {
  return fakeFetch(async (input) => {
    const url = urlOf(input);
    if (url.includes('DecodeVinValues')) return jsonResponse(vinPayload);
    if (url.includes('recallsByVehicle')) return jsonResponse(recalls);
    return jsonResponse({ error: 'not found' }, 404);
  });
}

describe('nhtsa adapter', () => {
  it('normalizes recallsByVehicle records', async () => {
    const result = await adapter.fetchDrafts(context(routedFetch()));

    expect(result.source).toBe('nhtsa');
    expect(result.errors).toEqual([]);
    expect(result.records).toHaveLength(recallsPayload.results.length);
    for (const { draft } of result.records) {
      expect(draft.category).toBe('vehicle');
      expect(draft.sourceId).toBeTruthy();
      expect(draft.sourceUrl).toContain('nhtsa.gov');
      expect(draft.recalledAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    // The raw record keeps fields the draft drops, e.g. the recall Component.
    expect(result.records[0]?.raw).toHaveProperty('Component');
    expect(result.records[0]?.raw).not.toEqual(result.records[0]?.draft);
  });

  it('skips a malformed recall record', async () => {
    const first = recallsPayload.results[0]!;
    const payload = {
      ...recallsPayload,
      results: [...recallsPayload.results, { ...first, NHTSACampaignNumber: '' }],
    };

    const result = await adapter.fetchDrafts(context(routedFetch(payload)));

    expect(result.records).toHaveLength(recallsPayload.results.length);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/nhtsa: record 6 skipped/);
  });

  it('decodes a VIN into a structured identifier', async () => {
    const decoded = await decodeVin(context(routedFetch()), '1HGCM82633A004352');

    expect(decoded.errors).toEqual([]);
    expect(decoded.brand).toBe('HONDA');
    expect(decoded.model).toBe('Accord');
    expect(decoded.identifiers).toEqual([
      { kind: 'vin', value: '1HGCM82633A004352', source: 'structured' },
    ]);
  });

  it('reports a VIN decode failure without throwing', async () => {
    const fetchImpl = fakeFetch(async () => jsonResponse({ error: 'down' }, 400));

    const decoded = await decodeVin(context(fetchImpl), '1HGCM82633A004352');

    expect(decoded.identifiers).toEqual([]);
    expect(decoded.errors[0]).toMatch(/nhtsa vin decode: fetch failed: HTTP 400/);
  });
});
